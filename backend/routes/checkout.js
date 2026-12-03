// Checkout route - creates Stripe payment sessions
const express = require('express');
const router = express.Router();
const supabase = require('../config/supabase');
const Stripe = require('stripe');
const jwt = require('jsonwebtoken');
const { randomUUID } = require('crypto');
const { sendEmail, buildOrderConfirmationEmail } = require('../utils/email');
const {
  isStripeTaxEnabled,
  buildStripeTaxSessionParams,
  formatStripeShippingAddress,
  getStripeShippingDetails,
} = require('../utils/stripeTax');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

function getUserId(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return null;

  try {
    const token = authHeader.split(' ')[1];
    return jwt.verify(token, process.env.JWT_SECRET).userId;
  } catch {
    return null;
  }
}

// -------------------------------------------------------
// ENDPOINT 1: Create Stripe Checkout Session
// POST /api/checkout
// Requires an authenticated account that owns the order and accepted the Terms.
// -------------------------------------------------------
router.post('/checkout', async (req, res) => {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'You must be logged in to check out' });

    const { order_id, success_url, cancel_url, free_shipping_code } = req.body;

    if (!order_id || !success_url || !cancel_url) {
      return res.status(400).json({ error: 'order_id, success_url, and cancel_url are required' });
    }
    if (free_shipping_code !== undefined && (typeof free_shipping_code !== 'string' ||
        !/^[A-Za-z0-9]{1,40}$/.test(free_shipping_code))) {
      return res.status(400).json({ error: 'Enter a valid free-shipping code.' });
    }

    const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000,http://localhost:3001')
      .split(',').map(origin => origin.trim()).filter(Boolean);
    for (const redirectUrl of [success_url, cancel_url]) {
      try {
        if (!allowedOrigins.includes(new URL(redirectUrl).origin)) {
          return res.status(400).json({ error: 'Checkout redirect URL is not allowed' });
        }
      } catch {
        return res.status(400).json({ error: 'Checkout redirect URL is invalid' });
      }
    }

    // Limit checkout sessions to the authenticated customer's own orders.
    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('*')
      .eq('id', order_id)
      .eq('user_id', userId)
      .single();

    if (orderError || !order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.customizations?.terms_accepted !== true || !order.customizations?.terms_accepted_at || !order.customizations?.terms_version) {
      return res.status(400).json({ error: 'Terms acceptance is required before payment' });
    }
    if (order.status !== 'placed' && order.status !== 'pending_payment') {
      return res.status(409).json({ error: 'This order is not available for payment' });
    }

    const { data: customer, error: customerError } = await supabase
      .from('users')
      .select('email, email_verified_at')
      .eq('id', userId)
      .single();
    if (customerError || !customer?.email) {
      return res.status(401).json({ error: 'Account email not found. Please log in again.' });
    }
    if (!customer.email_verified_at) {
      return res.status(403).json({ error: 'Verify your account email before checking out.' });
    }

    // Fetch the order items to display in Stripe
    const { data: items, error: itemsError } = await supabase
      .from('order_items')
      .select('quantity, product_name, unit_price_cents, selected_options, products(id, name, price_cents)')
      .eq('order_id', order_id);
    if (itemsError) {
      console.error('Failed to fetch order items for Stripe checkout:', itemsError);
      return res.status(500).json({ error: 'Failed to prepare order items for payment' });
    }

    const pricedItems = (items || []).map(item => ({
      item,
      name: item.product_name || item.products?.name || 'Product',
      unitPrice: item.unit_price_cents ?? item.products?.price_cents,
    }));
    const stripeTaxEnabled = isStripeTaxEnabled();
    if (pricedItems.some(({ unitPrice }) => !Number.isSafeInteger(unitPrice) || unitPrice < 0)) {
      return res.status(500).json({ error: 'Order contains invalid item pricing' });
    }

    const itemTotal = pricedItems.reduce((sum, { item, unitPrice }) => sum + unitPrice * item.quantity, 0);
    const shippingCents = order.customizations?.shipping_cents ?? 0;
    if (!Number.isSafeInteger(shippingCents) || shippingCents < 0) {
      return res.status(500).json({ error: 'Order contains an invalid shipping charge' });
    }
    if (pricedItems.length && itemTotal + shippingCents !== order.total_cents) {
      console.error('Order item, shipping, and total amounts do not match:', order_id);
      return res.status(500).json({ error: 'Order totals do not match the saved items' });
    }
    if (free_shipping_code && shippingCents === 0) {
      return res.status(400).json({ error: 'This order already qualifies for free shipping.' });
    }

    const reservationId = free_shipping_code ? randomUUID() : null;
    const chargedShippingCents = reservationId ? 0 : shippingCents;

    const lineItems = pricedItems.length
      ? pricedItems.filter(({ unitPrice }) => unitPrice > 0).map(({ item, name, unitPrice }) => {
        const options = item.selected_options || {};
        const optionLabels = [
          options.size,
          options.color,
          ...(Array.isArray(options.variants) ? options.variants.map(variant => variant.option) : []),
        ].filter(Boolean);
        return {
          price_data: {
            currency: 'usd',
            ...(stripeTaxEnabled ? { tax_behavior: 'exclusive' } : {}),
            product_data: { name: optionLabels.length ? `${name} (${optionLabels.join(', ')})` : name },
            unit_amount: unitPrice
          },
          quantity: item.quantity
        };
      })
      : [];

    if (pricedItems.length && chargedShippingCents > 0 && !stripeTaxEnabled) {
      lineItems.push({
        price_data: {
          currency: 'usd',
          product_data: { name: 'Shipping' },
          unit_amount: chargedShippingCents,
        },
        quantity: 1,
      });
    }

    if (!lineItems.length) {
      const fallbackSubtotal = order.total_cents - shippingCents;
      if (!Number.isSafeInteger(fallbackSubtotal) || fallbackSubtotal <= 0) {
        return res.status(400).json({ error: 'Order total must be greater than zero to check out' });
      }
      const orderName = order.customizations?.kit_name || 'Baseline Kit Order';
      lineItems.push({
        price_data: {
          currency: 'usd',
          ...(stripeTaxEnabled ? { tax_behavior: 'exclusive' } : {}),
          product_data: { name: orderName },
          unit_amount: fallbackSubtotal
        },
        quantity: 1
      });
    }

    // Create the Stripe checkout session
    const sessionParams = {
      payment_method_types: ['card'],
      line_items: lineItems,
      mode: 'payment',
      allow_promotion_codes: !reservationId,
      success_url,
      cancel_url,
      metadata: {
        order_id: order_id,
        user_id: userId,
        terms_version: order.customizations.terms_version,
        terms_accepted_at: order.customizations.terms_accepted_at,
        marketing_opt_in: String(order.customizations.marketing_opt_in === true),
        stripe_tax_enabled: String(stripeTaxEnabled),
        ...(reservationId ? { free_shipping_reservation_id: reservationId } : {}),
      }
    };
    sessionParams.customer_email = customer.email;
    if (stripeTaxEnabled) {
      Object.assign(sessionParams, buildStripeTaxSessionParams(chargedShippingCents));
    } else if (chargedShippingCents > 0 && !pricedItems.length) {
      sessionParams.line_items.push({
        price_data: {
          currency: 'usd',
          product_data: { name: 'Shipping' },
          unit_amount: chargedShippingCents,
        },
        quantity: 1,
      });
    }

    if (reservationId) {
      const { data: reserved, error: reserveError } = await supabase.rpc('reserve_free_shipping', {
        p_code: free_shipping_code, p_order_id: order_id, p_reservation_id: reservationId,
      });
      if (reserveError) throw reserveError;
      if (!reserved) return res.status(400).json({ error: 'Free-shipping code is invalid, expired, or fully used.' });
    }

    let session;
    try {
      session = await stripe.checkout.sessions.create(sessionParams);
    } catch (error) {
      if (reservationId && error.type === 'StripeInvalidRequestError') {
        const { error: releaseError } = await supabase.from('free_shipping_reservations')
          .update({ status: 'released' }).eq('id', reservationId).eq('status', 'reserved');
        if (releaseError) console.error('Failed to release rejected promotion reservation:', releaseError);
      } else if (reservationId) {
        console.error('Checkout creation uncertain; promotion reservation retained:', reservationId, order_id);
      }
      throw error;
    }

    res.status(200).json({
      session_id: session.id,
      url: session.url,
      message: 'Redirect customer to this URL'
    });

  } catch (error) {
    console.error('Checkout error:', error?.message || error);
    res.status(500).json({ error: error?.message || 'Server error creating checkout session' });
  }
});

// -------------------------------------------------------
// ENDPOINT 2: Stripe Webhook (Stripe calls this after payment)
// POST /api/webhooks/stripe
// -------------------------------------------------------
router.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  let event;

  if (!webhookSecret) {
    console.error('Stripe webhook secret is not configured');
    return res.status(500).json({ error: 'Stripe webhook is not configured' });
  }

  try {
    event = stripe.webhooks.constructEvent(
      req.rawBody || req.body,
      sig,
      webhookSecret
    );
  } catch (err) {
    console.error('Webhook signature error:', err.message);
    return res.status(400).json({ error: 'Webhook signature verification failed' });
  }

  if (event.type === 'checkout.session.expired' && event.data.object.metadata?.free_shipping_reservation_id) {
    const { error } = await supabase.from('free_shipping_reservations')
      .update({ status: 'released' })
      .eq('id', event.data.object.metadata.free_shipping_reservation_id).eq('status', 'reserved');
    if (error) {
      console.error('Failed to release expired promotion reservation:', error);
      return res.status(500).json({ error: 'Failed to release promotion reservation' });
    }
  }

  // Handle successful payment
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const orderId = session.metadata.order_id;

    if (!orderId) {
      console.error('Stripe checkout session is missing its order ID:', session.id);
      return res.status(400).json({ error: 'Stripe session is missing its order ID' });
    }

    if (!Number.isSafeInteger(session.amount_total) || session.amount_total < 0 ||
        !['paid', 'no_payment_required'].includes(session.payment_status)) {
      console.error('Stripe checkout session has an invalid total:', session.id);
      return res.status(400).json({ error: 'Stripe session has an invalid payment total' });
    }
    if (session.metadata.free_shipping_reservation_id) {
      const { error: reservationError, data: reservations } = await supabase.from('free_shipping_reservations')
        .update({ status: 'redeemed' }).eq('id', session.metadata.free_shipping_reservation_id)
        .eq('order_id', orderId).in('status', ['reserved', 'redeemed']).select('id');
      if (reservationError || !reservations?.length) {
        console.error('Failed to redeem free-shipping reservation:', reservationError || session.id);
        return res.status(500).json({ error: 'Failed to redeem free-shipping reservation' });
      }
    }

    const { data: order, error: orderError } = await supabase
      .from('orders')
      .select('customizations, user_id')
      .eq('id', orderId)
      .single();
    if (orderError || !order) {
      console.error('Failed to fetch paid order for Stripe webhook:', orderError || `Order ${orderId} not found`);
      return res.status(500).json({ error: 'Failed to fetch order after payment' });
    }

    const taxCents = session.total_details?.amount_tax ?? 0;
    if (!Number.isSafeInteger(taxCents) || taxCents < 0) {
      console.error('Stripe checkout session has an invalid tax amount:', session.id);
      return res.status(400).json({ error: 'Stripe session has an invalid tax amount' });
    }
    const shippingCents = session.metadata.stripe_tax_enabled === 'true'
      ? (session.total_details?.amount_shipping ?? session.shipping_cost?.amount_total ?? 0)
      : (session.metadata.free_shipping_reservation_id ? 0 : (order.customizations?.shipping_cents ?? 0));
    const updatedCustomizations = {
      ...(order.customizations || {}),
      stripe_session_id: session.id,
      stripe_tax_cents: taxCents,
      stripe_discount_cents: session.total_details?.amount_discount ?? 0,
      stripe_shipping_cents: shippingCents,
      stripe_subtotal_cents: session.amount_subtotal,
      stripe_paid_total_cents: session.amount_total,
    };
    const orderUpdate = {
      status: 'paid',
      total_cents: session.amount_total,
      customizations: updatedCustomizations,
    };
    if (session.metadata.stripe_tax_enabled === 'true') {
      try {
        const shippingDetails = getStripeShippingDetails(session);
        if (shippingDetails) {
          orderUpdate.shipping_address = formatStripeShippingAddress(shippingDetails);
        } else {
          console.warn('Stripe checkout session omitted shipping details; retaining the address supplied before checkout:', session.id);
        }
      } catch (error) {
        console.error('Stripe checkout session returned an invalid shipping address; retaining the address supplied before checkout:', session.id, error.message);
      }
    }

    const { error: updateError, data: updatedOrders } = await supabase
      .from('orders')
      .update(orderUpdate)
      .eq('id', orderId)
      .select('id');

    if (updateError || !updatedOrders?.length) {
      console.error('Failed to mark paid order from Stripe webhook:', updateError || `Order ${orderId} not found`);
      return res.status(500).json({ error: 'Failed to update order after payment' });
    }

    if (updatedCustomizations.marketing_opt_in === true && order.user_id) {
      const { error: consentError } = await supabase.from('users').update({
        marketing_email_opt_in: true,
        marketing_email_opt_in_at: updatedCustomizations.marketing_opt_in_at || new Date().toISOString(),
        marketing_email_unsubscribed_at: null,
      }).eq('id', order.user_id);
      if (consentError) {
        console.error('Failed to save customer marketing consent after payment:', order.user_id, consentError);
        return res.status(500).json({ error: 'Failed to save email preferences after payment' });
      }
    }

    if (!order.customizations?.order_confirmation_email_sent_at) {
      try {
        const [{ data: customer, error: customerError }, { data: items, error: itemsError }] = await Promise.all([
          supabase.from('users').select('email').eq('id', order.user_id).single(),
          supabase.from('order_items').select('quantity, product_name, products(name)').eq('order_id', orderId),
        ]);
        if (customerError || !customer?.email) {
          throw new Error('Unable to find customer email for paid order');
        }
        if (itemsError) {
          throw new Error(`Unable to fetch paid order items: ${itemsError.message}`);
        }

        await sendEmail({
          to: customer.email,
          ...buildOrderConfirmationEmail({
            orderId,
            items: items || [],
            totalCents: session.amount_total,
          }),
          idempotencyKey: `order-confirmation-${orderId}`,
        });

        const { error: emailMarkerError } = await supabase
          .from('orders')
          .update({
            customizations: {
              ...(order.customizations || {}),
              ...updatedCustomizations,
              order_confirmation_email_sent_at: new Date().toISOString(),
            },
          })
          .eq('id', orderId);
        if (emailMarkerError) {
          throw new Error(`Confirmation sent but email status could not be saved: ${emailMarkerError.message}`);
        }
      } catch (emailError) {
        if (emailError.name === 'EmailConfigurationError') {
          console.error('Paid order confirmation email skipped: Resend is not configured');
        } else {
          console.error('Paid order confirmation email failed:', emailError.message);
          return res.status(500).json({ error: 'Paid order confirmation email could not be delivered' });
        }
      }
    }

    console.log(`Order ${orderId} marked as paid`);
  }

  res.json({ received: true });
});

module.exports = router;
