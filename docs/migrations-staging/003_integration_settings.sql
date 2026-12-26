-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 003: Move secrets out of publicly-readable site_content into a locked-down table.
-- Data is copied with INSERT...SELECT (no secret literals in this file).
-- App cutover (edge functions read from here; settings UI writes via server path)
-- happens in Stage 6 — until then the site_content rows stay as the live source.

CREATE TABLE IF NOT EXISTS public.integration_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.integration_settings ENABLE ROW LEVEL SECURITY;

-- Explicit table privileges (Supabase default privileges vary by project setup;
-- make the outcome deterministic regardless):
REVOKE ALL ON public.integration_settings FROM PUBLIC;
REVOKE ALL ON public.integration_settings FROM anon;
GRANT SELECT ON public.integration_settings TO authenticated;   -- RLS policy still gates rows to admins
GRANT ALL ON public.integration_settings TO service_role;

-- Admins may SELECT (settings screens); no INSERT/UPDATE/DELETE policies for
-- authenticated => writes are service-role only (server-side path in Stage 6).
DROP POLICY IF EXISTS "Admins can view integration settings" ON public.integration_settings;
CREATE POLICY "Admins can view integration settings"
  ON public.integration_settings FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

-- updated_at trigger (reuse existing function)
DROP TRIGGER IF EXISTS update_integration_settings_updated_at ON public.integration_settings;
CREATE TRIGGER update_integration_settings_updated_at
  BEFORE UPDATE ON public.integration_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Copy current settings (idempotent; does not delete the site_content rows)
INSERT INTO public.integration_settings (key, value)
SELECT 'webhook_settings', content FROM public.site_content WHERE section = 'webhook_settings'
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.integration_settings (key, value)
SELECT 'career_settings', content FROM public.site_content WHERE section = 'career_settings'
ON CONFLICT (key) DO NOTHING;

-- Contact-form admin notification address currently lives in the PUBLIC
-- `contact` section (adminNotificationEmail) — copy just that field server-side.
INSERT INTO public.integration_settings (key, value)
SELECT 'contact_notifications',
       jsonb_build_object('adminNotificationEmail', content ->> 'adminNotificationEmail')
  FROM public.site_content WHERE section = 'contact'
ON CONFLICT (key) DO NOTHING;

-- Post-cutover cleanup (Stage 6, separate approved step — DO NOT uncomment yet):
-- UPDATE public.site_content SET content = content - 'webhookUrl'
--  WHERE section = 'webhook_settings';
-- UPDATE public.site_content SET content = content - 'webhookUrl' - 'adminEmail'
--  WHERE section = 'career_settings';
