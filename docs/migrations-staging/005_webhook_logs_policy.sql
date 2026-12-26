-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 005: webhook_logs INSERT becomes service-role only.
-- Precondition verified in code: send-webhook logs with SUPABASE_SERVICE_ROLE_KEY
-- (bypasses RLS), so dropping the permissive anon policy does not break logging.
DROP POLICY IF EXISTS "Anyone can insert webhook logs" ON public.webhook_logs;
-- No replacement INSERT policy: authenticated/anon inserts are denied by default (RLS on).
