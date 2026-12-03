const express = require('express');
const supabase = require('../config/supabase');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_NAMES = new Set([
  'page_view',
  'product_view',
  'kit_view',
  'quiz_start',
  'quiz_step',
  'quiz_complete',
  'cart_view',
  'cart_add',
  'cart_remove',
  'checkout_start',
  'purchase_complete',
  'search',
]);
const ACCOUNT_SORTS = new Set([
  'created_at',
  'email',
  'name',
  'orders_count',
  'total_spend_cents',
  'last_order_at',
  'email_verified_at',
  'marketing_email_opt_in',
]);
const STATIC_PUBLIC_PATHS = new Set([
  '/',
  '/products',
  '/kits',
  '/education',
  '/mission',
  '/privacy',
  '/terms',
  '/cancel',
]);

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function cleanPagePath(value) {
  if (typeof value !== 'string' || value.length > 200 || value.includes('?') || value.includes('#')) return null;
  if (STATIC_PUBLIC_PATHS.has(value)) return value;
  if (/^\/education\/[a-z0-9-]{1,120}$/.test(value)) return value;
  const detailMatch = value.match(/^\/(products|kits)\/([0-9a-f-]{36})$/i);
  if (!detailMatch || !isUuid(detailMatch[2])) return null;
  return value;
}

router.post('/analytics/events', async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const allowedFields = new Set([
    'event_id', 'visitor_id', 'session_id', 'event_name',
    'page_path', 'subject_type', 'subject_id', 'quiz_step',
  ]);
  if (Object.keys(body).some(key => !allowedFields.has(key))) {
    return res.status(400).json({ error: 'Unexpected analytics fields.' });
  }
  const {
    event_id: eventId,
    visitor_id: visitorId,
    session_id: sessionId,
    event_name: eventName,
    subject_type: subjectType,
    subject_id: subjectId,
    quiz_step: quizStep,
  } = body;
  if (!isUuid(eventId) || !isUuid(visitorId) || !isUuid(sessionId) || !EVENT_NAMES.has(eventName)) {
    return res.status(400).json({ error: 'Invalid analytics event.' });
  }

  const pagePath = body.page_path === undefined ? null : cleanPagePath(body.page_path);
  if (body.page_path !== undefined && !pagePath) {
    return res.status(400).json({ error: 'Invalid analytics page path.' });
  }
  if (['page_view', 'product_view', 'kit_view'].includes(eventName) && !pagePath) {
    return res.status(400).json({ error: 'A page path is required for this event.' });
  }
  const requiresSubject = eventName === 'product_view' || eventName === 'kit_view';
  if (requiresSubject) {
    const expectedType = eventName === 'product_view' ? 'product' : 'kit';
    if (subjectType !== expectedType || !isUuid(subjectId) ||
        pagePath !== `/${expectedType === 'product' ? 'products' : 'kits'}/${subjectId}`) {
      return res.status(400).json({ error: 'Invalid analytics subject.' });
    }
  } else if (subjectType !== undefined || subjectId !== undefined) {
    return res.status(400).json({ error: 'This event cannot include a subject.' });
  }
  if (eventName === 'quiz_step') {
    if (!Number.isInteger(quizStep) || quizStep < 1 || quizStep > 50) {
      return res.status(400).json({ error: 'Invalid quiz step.' });
    }
  } else if (quizStep !== undefined) {
    return res.status(400).json({ error: 'This event cannot include a quiz step.' });
  }

  try {
    const { data: accepted, error } = await supabase.rpc('record_site_analytics_event', {
      p_event_id: eventId,
      p_visitor_id: visitorId,
      p_session_id: sessionId,
      p_event_name: eventName,
      p_page_path: pagePath,
      p_subject_type: subjectType || null,
      p_subject_id: subjectId || null,
      p_quiz_step: quizStep || null,
    });
    if (error) throw error;
    if (!accepted) return res.status(429).json({ error: 'Analytics event rate limit reached.' });
    res.status(202).json({ accepted: true });
  } catch (error) {
    console.error('Unable to record anonymous analytics event:', error.message);
    res.status(500).json({ error: 'Unable to record analytics event.' });
  }
});

router.get('/admin/analytics', requireAdmin, async (req, res) => {
  const requestedDays = Number(req.query.days || 30);
  if (![7, 30, 90].includes(requestedDays)) {
    return res.status(400).json({ error: 'days must be 7, 30, or 90.' });
  }
  try {
    const since = new Date(Date.now() - requestedDays * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase.rpc('admin_site_analytics', { p_since: since });
    if (error) throw error;
    res.json({ days: requestedDays, ...(data || {}) });
  } catch (error) {
    console.error('Admin site analytics error:', error.message);
    res.status(500).json({ error: 'Failed to load site analytics.' });
  }
});

router.get('/admin/accounts', requireAdmin, async (req, res) => {
  const search = typeof req.query.search === 'string'
    ? req.query.search.replace(/[^a-zA-Z0-9@._+-]/g, ' ').trim().slice(0, 80)
    : '';
  const sortBy = typeof req.query.sort === 'string' && ACCOUNT_SORTS.has(req.query.sort)
    ? req.query.sort : 'created_at';
  const direction = req.query.direction === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Math.min(Number.parseInt(req.query.page, 10) || 1, 100000));
  const limit = 50;
  try {
    const { data, error } = await supabase.rpc('admin_list_accounts', {
      p_search: search,
      p_sort_by: sortBy,
      p_sort_direction: direction,
      p_limit: limit,
      p_offset: (page - 1) * limit,
    });
    if (error) throw error;
    res.json({ page, limit, ...(data || { items: [], total: 0 }) });
  } catch (error) {
    console.error('Admin accounts list error:', error.message);
    res.status(500).json({ error: 'Failed to load customer accounts.' });
  }
});

router.get('/cron/analytics-retention', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'Analytics retention is not configured.' });
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized.' });
  try {
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await supabase.from('site_analytics_events')
      .delete({ count: 'exact' }).lt('occurred_at', cutoff);
    if (error) throw error;
    res.json({ deleted: count || 0, retained_days: 90 });
  } catch (error) {
    console.error('Analytics retention cleanup error:', error.message);
    res.status(500).json({ error: 'Failed to apply analytics retention.' });
  }
});

module.exports = router;
