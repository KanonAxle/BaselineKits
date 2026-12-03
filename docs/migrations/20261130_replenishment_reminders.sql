ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS replenishment_interval_days INTEGER
  CHECK (replenishment_interval_days IS NULL OR replenishment_interval_days BETWEEN 1 AND 3650);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS marketing_email_opt_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS marketing_email_unsubscribed_at TIMESTAMPTZ;

UPDATE public.users AS u
SET marketing_email_opt_in = true,
    marketing_email_opt_in_at = consent.first_consent
FROM (
  SELECT user_id, MIN(COALESCE((customizations->>'marketing_opt_in_at')::timestamptz, created_at)) AS first_consent
  FROM public.orders
  WHERE user_id IS NOT NULL
    AND status IN ('paid', 'processing', 'packed', 'shipped', 'delivered')
    AND customizations->>'marketing_opt_in' = 'true'
  GROUP BY user_id
) AS consent
WHERE consent.user_id = u.id
  AND u.marketing_email_opt_in = false
  AND u.marketing_email_unsubscribed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.quarterly_replenishment_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  quarter_start DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'sent', 'skipped', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  UNIQUE (user_id, quarter_start)
);

CREATE INDEX IF NOT EXISTS quarterly_replenishment_runs_status_idx
  ON public.quarterly_replenishment_runs (status, updated_at);

CREATE TABLE IF NOT EXISTS public.seasonal_kit_reminder_log (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  source_kit_id UUID NOT NULL REFERENCES public.kits(id) ON DELETE CASCADE,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.marketing_email_unsubscribe_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS marketing_email_unsubscribe_tokens_user_idx
  ON public.marketing_email_unsubscribe_tokens (user_id);

ALTER TABLE public.quarterly_replenishment_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seasonal_kit_reminder_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketing_email_unsubscribe_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.quarterly_replenishment_runs FROM anon, authenticated;
REVOKE ALL ON TABLE public.seasonal_kit_reminder_log FROM anon, authenticated;
REVOKE ALL ON TABLE public.marketing_email_unsubscribe_tokens FROM anon, authenticated;
GRANT ALL ON TABLE public.quarterly_replenishment_runs TO service_role;
GRANT ALL ON TABLE public.seasonal_kit_reminder_log TO service_role;
GRANT ALL ON TABLE public.marketing_email_unsubscribe_tokens TO service_role;

CREATE OR REPLACE FUNCTION public.claim_quarterly_replenishment_run(p_user_id UUID, p_quarter_start DATE)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  run_id UUID;
BEGIN
  INSERT INTO public.quarterly_replenishment_runs (user_id, quarter_start, status)
  VALUES (p_user_id, p_quarter_start, 'processing')
  ON CONFLICT (user_id, quarter_start) DO UPDATE
    SET status = 'processing', updated_at = now()
    WHERE quarterly_replenishment_runs.status = 'failed'
       OR (quarterly_replenishment_runs.status = 'processing'
           AND quarterly_replenishment_runs.updated_at < now() - interval '30 minutes')
  RETURNING id INTO run_id;
  RETURN run_id;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_quarterly_replenishment_run(UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_quarterly_replenishment_run(UUID, DATE) TO service_role;
