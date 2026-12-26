-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 006: Audit columns population.
-- Requires 002 (status_changed_at/by columns on leads).

CREATE OR REPLACE FUNCTION public.track_lead_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.status_changed_at := now();
    NEW.status_changed_by := auth.uid(); -- may be NULL for service-role/system writes
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS track_lead_status_change ON public.leads;
CREATE TRIGGER track_lead_status_change
  BEFORE UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.track_lead_status_change();

CREATE OR REPLACE FUNCTION public.set_updated_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_site_content_updated_by ON public.site_content;
CREATE TRIGGER set_site_content_updated_by
  BEFORE INSERT OR UPDATE ON public.site_content
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_by();
