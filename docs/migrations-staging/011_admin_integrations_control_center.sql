-- STAGING/PRODUCTION REVIEW DRAFT — DO NOT APPLY WITHOUT OWNER APPROVAL
-- 011_admin_integrations_control_center.sql
--
-- Purpose:
-- - Add audit log for integration configuration changes performed via
--   admin-integrations Edge Function.
-- - Add optional connection-test history table for dashboard status.
-- - Does NOT weaken existing integration_settings RLS.
--
-- Preconditions:
-- - 003_integration_settings.sql applied
-- - public.has_role(uuid, app_role) exists
-- - auth.users exists
--
-- Safe to re-run: uses IF NOT EXISTS / DROP POLICY IF EXISTS patterns.

CREATE TABLE IF NOT EXISTS public.integration_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  integration_key text NOT NULL,
  action text NOT NULL,
  success boolean NOT NULL DEFAULT true,
  details jsonb NOT NULL DEFAULT '{}'::jsonb, -- NEVER store secret values
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.integration_audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.integration_audit_log FROM PUBLIC;
REVOKE ALL ON public.integration_audit_log FROM anon;
GRANT SELECT ON public.integration_audit_log TO authenticated; -- gated by RLS
GRANT ALL ON public.integration_audit_log TO service_role;

DROP POLICY IF EXISTS "Admins can view integration audit log" ON public.integration_audit_log;
CREATE POLICY "Admins can view integration audit log"
  ON public.integration_audit_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX IF NOT EXISTS idx_integration_audit_log_created_at
  ON public.integration_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_audit_log_key
  ON public.integration_audit_log (integration_key);

-- Optional: store non-secret connection test history (service-role writes only).
CREATE TABLE IF NOT EXISTS public.integration_connection_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id text NOT NULL,
  field_key text,
  status text NOT NULL CHECK (status IN ('passed','failed','skipped')),
  message text,
  tested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  tested_at timestamptz NOT NULL DEFAULT now(),
  details jsonb NOT NULL DEFAULT '{}'::jsonb -- sanitized, no secrets
);

ALTER TABLE public.integration_connection_tests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.integration_connection_tests FROM PUBLIC;
REVOKE ALL ON public.integration_connection_tests FROM anon;
GRANT SELECT ON public.integration_connection_tests TO authenticated;
GRANT ALL ON public.integration_connection_tests TO service_role;

DROP POLICY IF EXISTS "Admins can view integration connection tests" ON public.integration_connection_tests;
CREATE POLICY "Admins can view integration connection tests"
  ON public.integration_connection_tests FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX IF NOT EXISTS idx_integration_connection_tests_tested_at
  ON public.integration_connection_tests (tested_at DESC);
CREATE INDEX IF NOT EXISTS idx_integration_connection_tests_integration
  ON public.integration_connection_tests (integration_id);

-- NOTE: integration_settings remains the secret store (value jsonb). The
-- admin-integrations Edge Function encrypts secret values before upsert.
-- This migration does NOT migrate existing plaintext rows; handle via
-- reviewed one-off script after deployment approval.
