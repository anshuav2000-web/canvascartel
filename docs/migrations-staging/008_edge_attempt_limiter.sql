-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 008: Edge-Function-level abuse protection (acceptance check 2).
-- The submit-inquiry Edge Function records every attempt (success or failure)
-- here via the service-role client and enforces sliding-window limits BEFORE
-- spending a Turnstile Siteverify call:
--   per IP hash:    > 30 attempts / 10 minutes  -> 429
--   per email hash: > 10 attempts / 10 minutes  -> 429
-- Identifier hashing: HMAC-SHA256 with a server-side key (ATTEMPT_HASH_KEY Edge
-- secret), computed in the function — unsalted SHA-256 of IPs/emails is reversible
-- by dictionary attack and must NOT be used. Raw IPs/emails are never stored.
-- Retention: rows older than 24h are purged by a daily job (Stage 6; requires
-- pg_cron — verify extension availability on staging, then schedule e.g.:
--   SELECT cron.schedule('purge-submit-attempts', '15 3 * * *',
--     $$DELETE FROM public.submit_attempts WHERE created_at < now() - interval '24 hours'$$);
-- Until pg_cron is enabled, purge manually on staging during tests.

CREATE TABLE public.submit_attempts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash    text,
  email_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.submit_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.submit_attempts FROM PUBLIC;
REVOKE ALL ON public.submit_attempts FROM anon, authenticated;
GRANT ALL ON public.submit_attempts TO service_role;
-- No policies: service_role bypasses RLS; browser roles have neither grants nor policies.

CREATE INDEX IF NOT EXISTS submit_attempts_ip_idx
  ON public.submit_attempts (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS submit_attempts_email_idx
  ON public.submit_attempts (email_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS submit_attempts_created_idx
  ON public.submit_attempts (created_at DESC);

-- Atomic record+count (fixes the insert-then-count race: concurrent requests
-- for the same identifier serialize on advisory locks, always taken in the
-- fixed order ip -> email to avoid deadlocks).
CREATE OR REPLACE FUNCTION public.record_submit_attempt(p_ip_hash text, p_email_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count int;
BEGIN
  IF p_ip_hash IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ip:' || p_ip_hash));
  END IF;
  IF p_email_hash IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('em:' || p_email_hash));
  END IF;

  INSERT INTO public.submit_attempts (ip_hash, email_hash) VALUES (p_ip_hash, p_email_hash);

  IF p_ip_hash IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.submit_attempts
     WHERE ip_hash = p_ip_hash AND created_at > now() - interval '10 minutes';
    IF v_count > 30 THEN RETURN false; END IF;
  END IF;

  IF p_email_hash IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.submit_attempts
     WHERE email_hash = p_email_hash AND created_at > now() - interval '10 minutes';
    IF v_count > 10 THEN RETURN false; END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.record_submit_attempt(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_submit_attempt(text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_submit_attempt(text, text) TO service_role;
