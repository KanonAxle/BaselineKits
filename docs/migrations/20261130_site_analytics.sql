CREATE TABLE IF NOT EXISTS public.site_analytics_events (
  event_id UUID PRIMARY KEY,
  visitor_id UUID NOT NULL,
  session_id UUID NOT NULL,
  event_name TEXT NOT NULL CHECK (event_name IN (
    'page_view', 'product_view', 'kit_view', 'quiz_start', 'quiz_step',
    'quiz_complete', 'cart_view', 'cart_add', 'cart_remove', 'checkout_start',
    'purchase_complete', 'search'
  )),
  page_path TEXT CHECK (
    page_path IS NULL OR (
      length(page_path) BETWEEN 1 AND 200
      AND left(page_path, 1) = '/'
      AND position('?' IN page_path) = 0
      AND position('#' IN page_path) = 0
    )
  ),
  subject_type TEXT CHECK (subject_type IS NULL OR subject_type IN ('product', 'kit')),
  subject_id UUID,
  quiz_step SMALLINT CHECK (quiz_step IS NULL OR quiz_step BETWEEN 1 AND 50),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (subject_type IS NULL AND subject_id IS NULL)
    OR (subject_type IS NOT NULL AND subject_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS site_analytics_events_occurred_idx
  ON public.site_analytics_events (occurred_at);
CREATE INDEX IF NOT EXISTS site_analytics_events_name_occurred_idx
  ON public.site_analytics_events (event_name, occurred_at);
CREATE INDEX IF NOT EXISTS site_analytics_events_page_occurred_idx
  ON public.site_analytics_events (page_path, occurred_at)
  WHERE event_name = 'page_view';
CREATE INDEX IF NOT EXISTS site_analytics_events_subject_occurred_idx
  ON public.site_analytics_events (subject_type, subject_id, occurred_at)
  WHERE subject_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_user_status_created_idx
  ON public.orders (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_user_created_idx
  ON public.orders (status, user_id, created_at DESC);

ALTER TABLE public.site_analytics_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.site_analytics_events FROM anon, authenticated;
GRANT ALL ON TABLE public.site_analytics_events TO service_role;

CREATE OR REPLACE FUNCTION public.record_site_analytics_event(
  p_event_id UUID,
  p_visitor_id UUID,
  p_session_id UUID,
  p_event_name TEXT,
  p_page_path TEXT DEFAULT NULL,
  p_subject_type TEXT DEFAULT NULL,
  p_subject_id UUID DEFAULT NULL,
  p_quiz_step SMALLINT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  recent_event_count INTEGER;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.site_analytics_events WHERE event_id = p_event_id
  ) THEN
    RETURN TRUE;
  END IF;

  SELECT count(*) INTO recent_event_count
  FROM public.site_analytics_events
  WHERE visitor_id = p_visitor_id
    AND occurred_at > now() - interval '1 minute';

  IF recent_event_count >= 120 THEN
    RETURN FALSE;
  END IF;

  INSERT INTO public.site_analytics_events (
    event_id, visitor_id, session_id, event_name, page_path,
    subject_type, subject_id, quiz_step
  ) VALUES (
    p_event_id, p_visitor_id, p_session_id, p_event_name, p_page_path,
    p_subject_type, p_subject_id, p_quiz_step
  )
  ON CONFLICT (event_id) DO NOTHING;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.record_site_analytics_event(UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, SMALLINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_site_analytics_event(UUID, UUID, UUID, TEXT, TEXT, TEXT, UUID, SMALLINT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_site_analytics(p_since TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
WITH filtered AS (
  SELECT event_id, visitor_id, session_id, event_name, page_path, subject_type, subject_id, occurred_at
  FROM public.site_analytics_events
  WHERE occurred_at >= p_since
),
totals AS (
  SELECT
    count(*) FILTER (WHERE event_name = 'page_view') AS page_views,
    count(DISTINCT visitor_id) AS unique_visitors,
    count(DISTINCT (visitor_id, session_id)) AS sessions,
    count(*) FILTER (WHERE event_name = 'product_view') AS product_views,
    count(*) FILTER (WHERE event_name = 'kit_view') AS kit_views,
    count(*) FILTER (WHERE event_name = 'quiz_start') AS quiz_starts,
    count(*) FILTER (WHERE event_name = 'quiz_step') AS quiz_steps,
    count(*) FILTER (WHERE event_name = 'quiz_complete') AS quiz_completions,
    count(*) FILTER (WHERE event_name = 'cart_view') AS cart_views,
    count(*) FILTER (WHERE event_name = 'cart_add') AS cart_adds,
    count(*) FILTER (WHERE event_name = 'cart_remove') AS cart_removals,
    count(*) FILTER (WHERE event_name = 'checkout_start') AS checkout_starts,
    count(*) FILTER (WHERE event_name = 'purchase_complete') AS purchases,
    count(*) FILTER (WHERE event_name = 'search') AS searches
  FROM filtered
),
order_totals AS (
  SELECT
    count(*) AS paid_orders,
    COALESCE(sum(total_cents), 0) AS paid_revenue_cents
  FROM public.orders
  WHERE status IN ('paid', 'processing', 'packed', 'shipped', 'delivered')
    AND created_at >= p_since
)
SELECT jsonb_build_object(
  'totals', (SELECT to_jsonb(totals) FROM totals),
  'order_totals', (SELECT to_jsonb(order_totals) FROM order_totals),
  'daily', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('date', daily.day, 'events', daily.events, 'visitors', daily.visitors) ORDER BY daily.day)
    FROM (
      SELECT date_trunc('day', occurred_at)::date AS day,
             count(*) AS events,
             count(DISTINCT visitor_id) AS visitors
      FROM filtered
      GROUP BY date_trunc('day', occurred_at)::date
    ) AS daily
  ), '[]'::jsonb),
  'top_pages', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('path', pages.page_path, 'views', pages.views) ORDER BY pages.views DESC)
    FROM (
      SELECT page_path, count(*) AS views
      FROM filtered
      WHERE event_name = 'page_view' AND page_path IS NOT NULL
      GROUP BY page_path
      ORDER BY views DESC, page_path
      LIMIT 12
    ) AS pages
  ), '[]'::jsonb),
  'top_products', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', products.id, 'name', products.name, 'views', products.views) ORDER BY products.views DESC)
    FROM (
      SELECT p.id, p.name, count(*) AS views
      FROM filtered e
      JOIN public.products p ON p.id = e.subject_id
      WHERE e.event_name = 'product_view' AND e.subject_type = 'product'
      GROUP BY p.id, p.name
      ORDER BY views DESC, p.name
      LIMIT 12
    ) AS products
  ), '[]'::jsonb),
  'top_kits', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', kits.id, 'name', kits.name, 'views', kits.views) ORDER BY kits.views DESC)
    FROM (
      SELECT k.id, k.name, count(*) AS views
      FROM filtered e
      JOIN public.kits k ON k.id = e.subject_id
      WHERE e.event_name = 'kit_view' AND e.subject_type = 'kit'
      GROUP BY k.id, k.name
      ORDER BY views DESC, k.name
      LIMIT 12
    ) AS kits
  ), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_site_analytics(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_site_analytics(TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_list_accounts(
  p_search TEXT DEFAULT '',
  p_sort_by TEXT DEFAULT 'created_at',
  p_sort_direction TEXT DEFAULT 'desc',
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
WITH order_stats AS (
  SELECT
    user_id,
    count(*) AS orders_count,
    COALESCE(sum(total_cents), 0) AS total_spend_cents,
    max(created_at) AS last_order_at
  FROM public.orders
  WHERE status IN ('paid', 'processing', 'packed', 'shipped', 'delivered')
    AND user_id IS NOT NULL
  GROUP BY user_id
),
filtered AS (
  SELECT
    u.id,
    u.name,
    u.email,
    u.created_at,
    u.email_verified_at,
    u.marketing_email_opt_in,
    u.marketing_email_opt_in_at,
    u.marketing_email_unsubscribed_at,
    COALESCE(s.orders_count, 0) AS orders_count,
    COALESCE(s.total_spend_cents, 0) AS total_spend_cents,
    s.last_order_at
  FROM public.users u
  LEFT JOIN order_stats s ON s.user_id = u.id
  WHERE COALESCE(trim(p_search), '') = ''
     OR u.email ILIKE '%' || trim(p_search) || '%'
     OR COALESCE(u.name, '') ILIKE '%' || trim(p_search) || '%'
),
ordered AS (
  SELECT
    filtered.*,
    row_number() OVER (
      ORDER BY
        CASE WHEN p_sort_by = 'created_at' AND p_sort_direction = 'asc' THEN created_at END ASC NULLS LAST,
        CASE WHEN p_sort_by = 'created_at' AND p_sort_direction = 'desc' THEN created_at END DESC NULLS LAST,
        CASE WHEN p_sort_by = 'email' AND p_sort_direction = 'asc' THEN lower(email) END ASC,
        CASE WHEN p_sort_by = 'email' AND p_sort_direction = 'desc' THEN lower(email) END DESC,
        CASE WHEN p_sort_by = 'name' AND p_sort_direction = 'asc' THEN lower(COALESCE(name, '')) END ASC,
        CASE WHEN p_sort_by = 'name' AND p_sort_direction = 'desc' THEN lower(COALESCE(name, '')) END DESC,
        CASE WHEN p_sort_by = 'orders_count' AND p_sort_direction = 'asc' THEN orders_count END ASC,
        CASE WHEN p_sort_by = 'orders_count' AND p_sort_direction = 'desc' THEN orders_count END DESC,
        CASE WHEN p_sort_by = 'total_spend_cents' AND p_sort_direction = 'asc' THEN total_spend_cents END ASC,
        CASE WHEN p_sort_by = 'total_spend_cents' AND p_sort_direction = 'desc' THEN total_spend_cents END DESC,
        CASE WHEN p_sort_by = 'last_order_at' AND p_sort_direction = 'asc' THEN last_order_at END ASC NULLS LAST,
        CASE WHEN p_sort_by = 'last_order_at' AND p_sort_direction = 'desc' THEN last_order_at END DESC NULLS LAST,
        CASE WHEN p_sort_by = 'email_verified_at' AND p_sort_direction = 'asc' THEN email_verified_at END ASC NULLS LAST,
        CASE WHEN p_sort_by = 'email_verified_at' AND p_sort_direction = 'desc' THEN email_verified_at END DESC NULLS LAST,
        CASE WHEN p_sort_by = 'marketing_email_opt_in' AND p_sort_direction = 'asc' THEN marketing_email_opt_in END ASC,
        CASE WHEN p_sort_by = 'marketing_email_opt_in' AND p_sort_direction = 'desc' THEN marketing_email_opt_in END DESC,
        id ASC
    ) AS sort_order
  FROM filtered
)
SELECT jsonb_build_object(
  'total', (SELECT count(*) FROM filtered),
  'items', COALESCE((
    SELECT jsonb_agg(to_jsonb(page) - 'sort_order' ORDER BY page.sort_order)
    FROM (
      SELECT *
      FROM ordered
      ORDER BY sort_order
      LIMIT greatest(1, least(COALESCE(p_limit, 50), 100))
      OFFSET greatest(COALESCE(p_offset, 0), 0)
    ) AS page
  ), '[]'::jsonb)
);
$$;

REVOKE ALL ON FUNCTION public.admin_list_accounts(TEXT, TEXT, TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_accounts(TEXT, TEXT, TEXT, INTEGER, INTEGER)
  TO service_role;
