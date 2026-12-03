const express = require('express');
const jwt = require('jsonwebtoken');
const { createHash, randomBytes } = require('crypto');
const supabase = require('../config/supabase');
const { ProductSelectionError, resolveProductCartItem } = require('../utils/productPricing');
const { sendEmail, buildReplenishmentEmail } = require('../utils/email');
const {
  getQuarterStart,
  getPreviousQuarterStart,
  collectReplenishmentCandidates,
} = require('../utils/replenishment');

const router = express.Router();
function getSiteUrl() {
  const configured = (process.env.PUBLIC_SITE_URL || process.env.FRONTEND_URL || 'https://www.baselinekits.com')
    .split(',')[0].trim();
  return configured.replace(/\/+$/, '');
}

async function createUnsubscribeToken(supabaseClient, userId) {
  const token = randomBytes(32).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const { error } = await supabaseClient.from('marketing_email_unsubscribe_tokens').insert({
    token_hash: tokenHash,
    user_id: userId,
    expires_at: new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString(),
  });
  if (error) throw error;
  return token;
}

async function getSeasonalKit(supabaseClient, userId, orders, quarterStart) {
  const previousQuarter = getPreviousQuarterStart(quarterStart);
  const previousQuarterEnd = quarterStart.getTime();
  const recentOrders = orders.filter(order => {
    const created = Date.parse(order.created_at);
    return created >= previousQuarter.getTime() && created < previousQuarterEnd;
  });
  const recentKitIds = [...new Set(recentOrders.flatMap(order => [
    ...(typeof order.kit_id === 'string' ? [order.kit_id] : []),
    ...(Array.isArray(order.customizations?.purchased_kit_ids)
      ? order.customizations.purchased_kit_ids.filter(id => typeof id === 'string')
      : []),
  ]))];
  if (!recentKitIds.length) return null;

  const { data: kits, error: kitError } = await supabaseClient.from('kits')
    .select('id, name, is_visible').in('id', recentKitIds);
  if (kitError) throw kitError;
  const recentKitIdSet = new Set(recentKitIds);
  const candidateNames = (kits || []).flatMap(kit => {
    if (/\bwarm\b/i.test(kit.name)) return [{ source: kit, name: kit.name.replace(/\bwarm\b/i, 'Cold') }];
    if (/\bcold\b/i.test(kit.name)) return [{ source: kit, name: kit.name.replace(/\bcold\b/i, 'Warm') }];
    return [];
  });
  if (!candidateNames.length) return null;

  const { data: previousPurchases, error: orderError } = await supabaseClient.from('orders')
    .select('customizations').eq('user_id', userId)
    .in('status', ['paid', 'processing', 'packed', 'shipped', 'delivered']);
  if (orderError) throw orderError;
  const purchasedIds = new Set((previousPurchases || []).flatMap(order =>
    Array.isArray(order.customizations?.purchased_kit_ids)
      ? order.customizations.purchased_kit_ids.filter(id => typeof id === 'string')
      : []
  ));
  for (const order of orders) {
    if (typeof order.kit_id === 'string') purchasedIds.add(order.kit_id);
  }
  const { data: sentReminder, error: sentError } = await supabaseClient.from('seasonal_kit_reminder_log')
    .select('source_kit_id').eq('user_id', userId).maybeSingle();
  if (sentError) throw sentError;
  if (sentReminder) return null;

  for (const candidate of candidateNames) {
    if (purchasedIds.has(candidate.source.id)) continue;
    const { data: counterpart, error } = await supabaseClient.from('kits')
      .select('id, name').eq('name', candidate.name).eq('is_visible', true).maybeSingle();
    if (error) throw error;
    if (counterpart && !recentKitIdSet.has(counterpart.id) && !purchasedIds.has(counterpart.id)) {
      return { source_kit_id: candidate.source.id, id: counterpart.id, name: counterpart.name };
    }
  }
  return null;
}

async function getReminderDetails(supabaseClient, user, quarterStart, now) {
  const { data: orders, error } = await supabaseClient.from('orders')
    .select('id, kit_id, created_at, customizations, order_items(id, product_id, quantity, selected_options, products(id, name, category, is_visible, in_stock, sizes, replenishment_interval_days))')
    .eq('user_id', user.id)
    .in('status', ['paid', 'processing', 'packed', 'shipped', 'delivered'])
    .order('created_at', { ascending: false });
  if (error) throw error;
  const items = collectReplenishmentCandidates(orders || [], now);
  const seasonalKit = await getSeasonalKit(supabaseClient, user.id, orders || [], quarterStart);
  return { orders: orders || [], items, seasonalKit };
}

function buildQuickAddToken(items) {
  if (!items.length) return null;
  const tokenItems = items.slice(0, 25).map(item => ({
    product_id: item.product_id,
    quantity: item.quantity,
    selected_size: item.selected_size,
    selected_color: item.selected_color,
    selected_variants: item.selected_variants,
  }));
  return jwt.sign({ purpose: 'replenishment_cart', items: tokenItems }, process.env.JWT_SECRET, { expiresIn: '30d' });
}

async function sendQuarterlyReminder(supabaseClient, user, quarterStart, now) {
  const { data: runId, error: claimError } = await supabaseClient.rpc('claim_quarterly_replenishment_run', {
    p_user_id: user.id,
    p_quarter_start: quarterStart.toISOString().slice(0, 10),
  });
  if (claimError) throw claimError;
  if (!runId) return false;

  try {
    const { items, seasonalKit } = await getReminderDetails(supabaseClient, user, quarterStart, now);
    if (!items.length && !seasonalKit) {
      const { error: skipError } = await supabaseClient.from('quarterly_replenishment_runs')
        .update({ status: 'skipped', updated_at: new Date().toISOString() }).eq('id', runId);
      if (skipError) throw skipError;
      return false;
    }

    const { data: currentUser, error: userError } = await supabaseClient.from('users')
      .select('email, name, marketing_email_opt_in, marketing_email_unsubscribed_at, email_verified_at')
      .eq('id', user.id).maybeSingle();
    if (userError) throw userError;
    if (!currentUser || !currentUser.email || !currentUser.email_verified_at ||
        currentUser.marketing_email_opt_in !== true || currentUser.marketing_email_unsubscribed_at) {
      const { error: skipError } = await supabaseClient.from('quarterly_replenishment_runs')
        .update({ status: 'skipped', updated_at: new Date().toISOString() }).eq('id', runId);
      if (skipError) throw skipError;
      return false;
    }

    const quickAddToken = buildQuickAddToken(items);
    const quarterLabel = `Q${Math.floor(quarterStart.getUTCMonth() / 3) + 1} ${quarterStart.getUTCFullYear()}`;
    const unsubscribeToken = await createUnsubscribeToken(supabaseClient, user.id);
    await sendEmail({
      to: currentUser.email,
      ...buildReplenishmentEmail({
        name: currentUser.name,
        quarterLabel,
        items,
        cartUrl: quickAddToken ? `${getSiteUrl()}/cart?replenishment=${encodeURIComponent(quickAddToken)}` : null,
        seasonalKit,
        unsubscribeUrl: `${getSiteUrl()}/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`,
        postalAddress: process.env.BUSINESS_POSTAL_ADDRESS,
      }),
      idempotencyKey: `replenishment-${runId}`,
    });

    if (seasonalKit) {
      const { error: logError } = await supabaseClient.from('seasonal_kit_reminder_log')
        .upsert({ user_id: user.id, source_kit_id: seasonalKit.source_kit_id }, { onConflict: 'user_id', ignoreDuplicates: true });
      if (logError) throw logError;
    }
    const { error: completeError } = await supabaseClient.from('quarterly_replenishment_runs')
      .update({ status: 'sent', sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', runId);
    if (completeError) throw completeError;
    return true;
  } catch (error) {
    const { error: updateError } = await supabaseClient.from('quarterly_replenishment_runs')
      .update({ status: 'failed', updated_at: new Date().toISOString() }).eq('id', runId);
    if (updateError) console.error('Failed to release quarterly reminder run for retry:', user.id, updateError.message);
    throw error;
  }
}

router.get('/cron/replenishment', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'Reminder schedule is not configured.' });
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized.' });
  if (!process.env.RESEND_API_KEY || !process.env.BUSINESS_POSTAL_ADDRESS) {
    return res.status(503).json({ error: 'Email delivery is not fully configured.' });
  }

  const now = new Date();
  const quarterStart = getQuarterStart(now);
  if (now.getUTCDate() > 7) return res.json({ sent: 0, skipped: true, reason: 'outside-quarterly-send-window' });
  let sent = 0;
  const failures = [];
  try {
    for (let offset = 0; ; offset += 500) {
      const { data: users, error } = await supabase.from('users')
        .select('id, email, name').eq('marketing_email_opt_in', true)
        .is('marketing_email_unsubscribed_at', null).not('email_verified_at', 'is', null)
        .range(offset, offset + 499);
      if (error) throw error;
      for (const user of users || []) {
        try {
          if (await sendQuarterlyReminder(supabase, user, quarterStart, now)) sent += 1;
        } catch (error) {
          console.error('Quarterly reminder failed for customer:', user.id, error.message);
          failures.push(user.id);
        }
      }
      if (!users || users.length < 500) break;
    }
    return res.status(failures.length ? 500 : 200).json({ sent, failed: failures.length });
  } catch (error) {
    console.error('Quarterly reminder job failed:', error.message);
    return res.status(500).json({ error: 'Quarterly reminder job failed.' });
  }
});

router.post('/orders/replenishment-items', async (req, res) => {
  const { token } = req.body || {};
  if (typeof token !== 'string' || token.length > 5000) return res.status(400).json({ error: 'Invalid reminder link.' });
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(400).json({ error: 'This reminder link is invalid or expired.' });
  }
  if (payload.purpose !== 'replenishment_cart' ||
      !Array.isArray(payload.items) || !payload.items.length || payload.items.length > 25) {
    return res.status(400).json({ error: 'This reminder link is invalid or expired.' });
  }
  try {
    const ids = [...new Set(payload.items.map(item => item.product_id).filter(id => typeof id === 'string'))];
    if (ids.length !== payload.items.length) return res.status(400).json({ error: 'This reminder link is invalid.' });
    const { data: products, error } = await supabase.from('products')
      .select('id, name, price_cents, image_url, is_visible, in_stock, sizes, colors, variant_groups')
      .in('id', ids);
    if (error) throw error;
    const byId = new Map((products || []).map(product => [product.id, product]));
    const items = [];
    for (const item of payload.items) {
      const product = byId.get(item.product_id);
      if (!product || product.is_visible !== true || product.in_stock === false || product.in_stock === 0) continue;
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
          !Number.isSafeInteger(product.price_cents) || product.price_cents < 0) continue;
      const sizes = Array.isArray(product.sizes) ? product.sizes : [];
      const sizeOption = item.selected_size
        ? sizes.find(size => (typeof size === 'string' ? size : size?.label) === item.selected_size)
        : sizes.find(size => typeof size === 'string' || size?.in_stock !== false);
      if (item.selected_size && (!sizeOption || (typeof sizeOption !== 'string' && sizeOption.in_stock === false))) continue;
      if (sizes.length && !sizeOption) continue;
      const sizeColors = typeof sizeOption === 'object' && Array.isArray(sizeOption?.colors) && sizeOption.colors.length
        ? sizeOption.colors : product.colors;
      const colors = Array.isArray(sizeColors) ? sizeColors : [];
      const colorOption = item.selected_color
        ? colors.find(color => color?.name === item.selected_color)
        : colors.find(color => typeof color === 'string' || color?.in_stock !== false);
      if (item.selected_color && (!colorOption || colorOption.in_stock === false)) continue;
      if (colors.length && !colorOption) continue;
      const variantGroups = Array.isArray(product.variant_groups) ? product.variant_groups : [];
      if (variantGroups.some(group => !Array.isArray(group?.options) || !group.options.length)) continue;
      const selectedVariants = variantGroups.map((group, index) => {
        const requested = Array.isArray(item.selected_variants) ? item.selected_variants[index] : 0;
        return Number.isInteger(requested) && requested >= 0 && requested < group.options.length ? requested : 0;
      });
      let resolvedItem;
      try {
        resolvedItem = resolveProductCartItem(product, {
          selectedSize: typeof sizeOption === 'string' ? sizeOption : sizeOption?.label,
          selectedColor: colorOption?.name,
          selectedVariants,
        });
      } catch (error) {
        if (error instanceof ProductSelectionError) continue;
        throw error;
      }
      items.push({
        id: product.id,
        type: 'product',
        name: product.name,
        price_cents: resolvedItem.price_cents,
        quantity: item.quantity,
        image_url: product.image_url,
        selectedSize: resolvedItem.selected_options.size,
        selectedColor: resolvedItem.selected_options.color,
        selectedVariants,
      });
    }
    res.json({ items });
  } catch (error) {
    console.error('Unable to prepare reminder cart:', error.message);
    res.status(500).json({ error: 'Unable to prepare reminder items.' });
  }
});

router.post('/email-preferences/unsubscribe', async (req, res) => {
  const { token } = req.body || {};
  if (typeof token !== 'string' || token.length > 2000) return res.status(400).json({ error: 'Invalid unsubscribe link.' });
  try {
    if (!/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: 'Invalid unsubscribe link.' });
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const { data: tokenRecord, error: tokenError } = await supabase.from('marketing_email_unsubscribe_tokens')
      .select('user_id').eq('token_hash', tokenHash).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (tokenError) throw tokenError;
    if (!tokenRecord) return res.status(400).json({ error: 'This unsubscribe link is invalid or expired.' });
    const { data, error } = await supabase.from('users').update({
      marketing_email_opt_in: false,
      marketing_email_unsubscribed_at: new Date().toISOString(),
    }).eq('id', tokenRecord.user_id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Account not found.' });
    res.json({ message: 'You have been unsubscribed from preparedness reminder emails.' });
  } catch (error) {
    console.error('Unable to unsubscribe customer:', error.message);
    res.status(500).json({ error: 'Unable to update email preferences.' });
  }
});

module.exports = router;
