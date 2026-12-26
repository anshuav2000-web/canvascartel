-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 002: Integrity, role bootstrap trigger, indexes. Idempotent where practical.
-- PRECHECK first: SELECT DISTINCT status FROM public.job_applications;
-- (the status CHECK below is added NOT VALID until existing values are audited)

-- 1) New signups get a 'user' role row (admin row is still granted manually, once,
--    by the owner after verifying the admin account — never auto-granted here).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (NEW.id, NEW.email, NEW.raw_user_meta_data ->> 'full_name')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user')
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;

-- 2) profiles UPDATE must keep ownership (add WITH CHECK)
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- 3) leads: provenance + audit columns
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website',
  ADD COLUMN IF NOT EXISTS page_url text,
  ADD COLUMN IF NOT EXISTS status_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS status_changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- 4) leads CHECK constraints (only add if absent; existing rows are NOT re-validated
--    aggressively — length checks use generous limits matching frontend zod maxima)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_name_len') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_name_len
      CHECK (char_length(name) BETWEEN 1 AND 200) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_email_fmt') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_email_fmt
      CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_message_len') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_message_len
      CHECK (char_length(message) BETWEEN 1 AND 5000) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_source_ok') THEN
    ALTER TABLE public.leads ADD CONSTRAINT leads_source_ok
      CHECK (source IN ('website','contact','quiz','custom_package','quote_calculator','newsletter','career')) NOT VALID;
  END IF;
END $$;
-- After auditing existing rows on staging: ALTER TABLE ... VALIDATE CONSTRAINT ... per constraint.

-- 5) leads: hard DELETE for admins (UI soft-delete uses deleted_at via UPDATE;
--    hard delete remains available for verified spam/purge)
DROP POLICY IF EXISTS "Admins can delete leads" ON public.leads;
CREATE POLICY "Admins can delete leads"
  ON public.leads FOR DELETE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role));

-- 6) Indexes
CREATE INDEX IF NOT EXISTS leads_created_at_idx ON public.leads (created_at DESC);
CREATE INDEX IF NOT EXISTS leads_status_created_idx ON public.leads (status, created_at DESC);
CREATE INDEX IF NOT EXISTS leads_email_idx ON public.leads (email);
CREATE INDEX IF NOT EXISTS job_applications_created_at_idx ON public.job_applications (created_at DESC);
CREATE INDEX IF NOT EXISTS job_applications_status_idx ON public.job_applications (status);
CREATE INDEX IF NOT EXISTS webhook_logs_created_at_idx ON public.webhook_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS job_openings_active_sort_idx ON public.job_openings (is_active, sort_order);

-- 7) job_applications: constrain status (NOT VALID until distinct values audited)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'job_applications_status_ok') THEN
    ALTER TABLE public.job_applications ADD CONSTRAINT job_applications_status_ok
      CHECK (status IN ('new','reviewing','shortlisted','rejected','hired')) NOT VALID;
  END IF;
END $$;

-- 8) job_applications -> job_openings FK (nullable; backfill by title match)
ALTER TABLE public.job_applications
  ADD COLUMN IF NOT EXISTS job_opening_id uuid REFERENCES public.job_openings(id) ON DELETE SET NULL;

-- Deterministic backfill: if duplicate titles exist, earliest-created opening wins.
-- PRECHECK: SELECT title, count(*) FROM public.job_openings GROUP BY title HAVING count(*) > 1;
UPDATE public.job_applications ja
   SET job_opening_id = (
         SELECT jo.id FROM public.job_openings jo
          WHERE lower(trim(ja.position)) = lower(trim(jo.title))
          ORDER BY jo.created_at ASC
          LIMIT 1
       )
 WHERE ja.job_opening_id IS NULL
   AND EXISTS (SELECT 1 FROM public.job_openings jo
                WHERE lower(trim(ja.position)) = lower(trim(jo.title)));
