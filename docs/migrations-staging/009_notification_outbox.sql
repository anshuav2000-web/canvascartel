-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 009: Notification outbox (acceptance check 3).
-- Every lead insert atomically creates one pending row per channel
-- (webhook, email) via trigger. Retries update ONLY the outbox row — leads are
-- never re-inserted, so retries cannot create duplicate inquiries.
-- UNIQUE(lead_id, channel) makes enqueue idempotent.
-- Processor (Stage 6): pg_cron (1 min) -> pg_net POST to an internal-secret
-- Edge Function that claims due rows (FOR UPDATE SKIP LOCKED), delivers with
-- backoff 1m/5m/30m/2h/12h, max 6 attempts -> status 'failed' (dead letter,
-- visible + manually retryable in admin, Stage 7). Resend calls carry
-- Idempotency-Key = lead_id:channel; webhook payloads carry the lead id.

CREATE TABLE public.inquiry_notifications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id       uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  channel       text NOT NULL CHECK (channel IN ('webhook', 'email')),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts      int  NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, channel)
);

ALTER TABLE public.inquiry_notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.inquiry_notifications FROM PUBLIC;
REVOKE ALL ON public.inquiry_notifications FROM anon;
GRANT SELECT, UPDATE ON public.inquiry_notifications TO authenticated; -- RLS gates to admins
GRANT ALL ON public.inquiry_notifications TO service_role;

DROP POLICY IF EXISTS "Admins can view inquiry notifications" ON public.inquiry_notifications;
CREATE POLICY "Admins can view inquiry notifications"
  ON public.inquiry_notifications FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

-- Manual retry from admin (Stage 7): set status='pending', attempts=0,
-- next_retry_at=now(). UPDATE policy must constrain the NEW row identically.
DROP POLICY IF EXISTS "Admins can update inquiry notifications" ON public.inquiry_notifications;
CREATE POLICY "Admins can update inquiry notifications"
  ON public.inquiry_notifications FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX IF NOT EXISTS inquiry_notifications_due_idx
  ON public.inquiry_notifications (status, next_retry_at);

DROP TRIGGER IF EXISTS update_inquiry_notifications_updated_at ON public.inquiry_notifications;
CREATE TRIGGER update_inquiry_notifications_updated_at
  BEFORE UPDATE ON public.inquiry_notifications
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Enqueue on lead insert. SECURITY DEFINER because the inserting roles
-- (anon via old path / RPC owner) may lack INSERT rights on this table;
-- search_path locked and all objects qualified. No recursion: inserts into a
-- different table, never updates leads.
CREATE OR REPLACE FUNCTION public.enqueue_inquiry_notifications()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Grace period: next_retry_at is 2 minutes out so the retry processor can
  -- never claim the row while submit-inquiry is making its immediate attempt.
  INSERT INTO public.inquiry_notifications (lead_id, channel, next_retry_at)
  VALUES (NEW.id, 'webhook', now() + interval '2 minutes'),
         (NEW.id, 'email',    now() + interval '2 minutes')
  ON CONFLICT (lead_id, channel) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enqueue_inquiry_notifications ON public.leads;
CREATE TRIGGER enqueue_inquiry_notifications
  AFTER INSERT ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_inquiry_notifications();
