const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const requireAdmin = require('../middleware/requireAdmin');
const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

function bannerInput(body) {
  if (typeof body?.message !== 'string' || !body.message.trim() || body.message.trim().length > 240) {
    return { error: 'Banner text must contain 1 to 240 characters.' };
  }
  if (typeof body.active !== 'boolean') return { error: 'Banner visibility must be true or false.' };
  return { value: { message: body.message.trim(), active: body.active } };
}

function fail(res, error) {
  console.error('Promotion request failed:', error?.message || error);
  return res.status(500).json({ error: 'Unable to process promotion request.' });
}

router.get('/banners', async (req, res) => {
  try {
    const { data, error } = await supabase.from('storefront_banners')
      .select('id, message').eq('active', true).order('created_at');
    if (error) throw error;
    res.json(data);
  } catch (error) { fail(res, error); }
});

router.get('/admin/banners', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.from('storefront_banners').select('*').order('created_at');
    if (error) throw error;
    res.json(data);
  } catch (error) { fail(res, error); }
});

router.post('/admin/banners', requireAdmin, async (req, res) => {
  const { value, error: invalid } = bannerInput(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  try {
    const { data, error } = await supabase.from('storefront_banners').insert(value).select().single();
    if (error) throw error;
    res.status(201).json(data);
  } catch (error) { fail(res, error); }
});

router.put('/admin/banners/:id', requireAdmin, async (req, res) => {
  const { value, error: invalid } = bannerInput(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  try {
    const { data, error } = await supabase.from('storefront_banners').update(value)
      .eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Banner not found.' });
    res.json(data);
  } catch (error) { fail(res, error); }
});

router.delete('/admin/banners/:id', requireAdmin, async (req, res) => {
  try {
    const { data, error } = await supabase.from('storefront_banners').delete()
      .eq('id', req.params.id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Banner not found.' });
    res.json({ ok: true });
  } catch (error) { fail(res, error); }
});

router.get('/admin/promotions', requireAdmin, async (req, res) => {
  try {
    const shipping = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.from('free_shipping_codes')
        .select('*').order('created_at', { ascending: false }).order('id')
        .range(offset, offset + 999);
      if (error) throw error;
      shipping.push(...data);
      if (data.length < 1000) break;
    }
    const shippingWithCounts = await Promise.all(shipping.map(async code => {
      const [redeemed, reserved] = await Promise.all(['redeemed', 'reserved'].map(status =>
        supabase.from('free_shipping_reservations').select('id', { count: 'exact', head: true })
          .eq('code_id', code.id).eq('status', status)));
      if (redeemed.error) throw redeemed.error;
      if (reserved.error) throw reserved.error;
      return { ...code, redeemed_count: redeemed.count, reserved_count: reserved.count };
    }));
    const stripeCodes = [];
    for await (const code of stripe.promotionCodes.list({ limit: 100, expand: ['data.promotion.coupon'] })) {
      stripeCodes.push(code);
    }
    res.json({ shipping: shippingWithCounts, stripe: stripeCodes });
  } catch (error) { fail(res, error); }
});

router.post('/admin/promotions', requireAdmin, async (req, res) => {
  const { type, value, max_redemptions, expires_at } = req.body || {};
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{1,40}$/.test(code) || !['shipping', 'percent', 'amount'].includes(type)) {
    return res.status(400).json({ error: 'Enter an alphanumeric code and a valid promotion type.' });
  }
  if (max_redemptions != null && (!Number.isSafeInteger(max_redemptions) || max_redemptions < 1)) {
    return res.status(400).json({ error: 'Redemption limit must be a positive whole number.' });
  }
  const expiry = expires_at == null ? null : Date.parse(expires_at);
  if (expires_at != null && (!Number.isFinite(expiry) || expiry <= Date.now() + 60000)) {
    return res.status(400).json({ error: 'Expiration must be in the future.' });
  }
  if (type !== 'shipping' && (!Number.isSafeInteger(value) || value < 1 || (type === 'percent' && value > 100))) {
    return res.status(400).json({ error: 'Enter a valid discount amount.' });
  }
  try {
    const { data: existing, error: existingError } = await supabase.from('free_shipping_codes')
      .select('id').eq('code', code).maybeSingle();
    if (existingError) throw existingError;
    const stripeMatches = await stripe.promotionCodes.list({ code, active: true, limit: 1 });
    if (existing || stripeMatches.data.length) return res.status(409).json({ error: 'That code already exists.' });
    if (type === 'shipping') {
      const { data, error } = await supabase.from('free_shipping_codes')
        .insert({ code, max_redemptions: max_redemptions ?? null, expires_at: expiry ? new Date(expiry).toISOString() : null })
        .select().single();
      if (error?.code === '23505') return res.status(409).json({ error: 'That code already exists.' });
      if (error) throw error;
      return res.status(201).json(data);
    }
    const coupon = await stripe.coupons.create({
      duration: 'once',
      ...(type === 'percent' ? { percent_off: value } : { amount_off: value, currency: 'usd' }),
      name: code,
    });
    let promotion;
    try {
      promotion = await stripe.promotionCodes.create({
        code, promotion: { type: 'coupon', coupon: coupon.id },
        ...(max_redemptions ? { max_redemptions } : {}),
        ...(expiry ? { expires_at: Math.floor(expiry / 1000) } : {}),
      });
    } catch (error) {
      console.error('Stripe coupon created but promotion code creation failed or was uncertain:', coupon.id, error.message);
      return res.status(502).json({ error: 'The Stripe coupon was created, but the code could not be confirmed. Check Stripe before retrying.' });
    }
    res.status(201).json(promotion);
  } catch (error) {
    if (error?.type === 'StripeInvalidRequestError') return res.status(400).json({ error: error.message });
    fail(res, error);
  }
});

router.patch('/admin/promotions/:type/:id', requireAdmin, async (req, res) => {
  if (!['shipping', 'stripe'].includes(req.params.type) || typeof req.body?.active !== 'boolean') {
    return res.status(400).json({ error: 'A valid promotion type and status are required.' });
  }
  try {
    if (req.params.type === 'stripe') {
      return res.json(await stripe.promotionCodes.update(req.params.id, { active: req.body.active }));
    }
    const { data, error } = await supabase.from('free_shipping_codes')
      .update({ active: req.body.active }).eq('id', req.params.id).select().maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Promotion not found.' });
    res.json(data);
  } catch (error) {
    if (error?.type === 'StripeInvalidRequestError') return res.status(400).json({ error: error.message });
    fail(res, error);
  }
});

module.exports = router;
