-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 004: Unified inquiry intake (Option B architecture, owner-approved).
-- The browser calls ONLY the submit-inquiry Edge Function. That function
-- verifies a Cloudflare Turnstile token server-side, then calls this RPC with
-- the service-role key. EXECUTE is granted to service_role ONLY (see grants
-- below) so anon/authenticated browser roles cannot bypass the Edge Function.
-- The row is persisted first (leads); notifications/webhooks happen afterwards.
-- Direct anon INSERT on leads is revoked in a separate, commented step below
-- (enable only after the frontend cutover is verified on staging).

CREATE TABLE IF NOT EXISTS public.inquiry_rate_limits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text,
  message_hash  text,
  ip_hash       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.inquiry_rate_limits ENABLE ROW LEVEL SECURITY;
-- No policies: only the SECURITY DEFINER function below (as owner) writes here.
-- Explicit privileges (deterministic regardless of project default privileges):
REVOKE ALL ON public.inquiry_rate_limits FROM PUBLIC;
REVOKE ALL ON public.inquiry_rate_limits FROM anon, authenticated;
GRANT ALL ON public.inquiry_rate_limits TO service_role;

CREATE INDEX IF NOT EXISTS inquiry_rate_limits_email_idx
  ON public.inquiry_rate_limits (email, created_at DESC);
CREATE INDEX IF NOT EXISTS inquiry_rate_limits_hash_idx
  ON public.inquiry_rate_limits (message_hash, created_at DESC);

CREATE OR REPLACE FUNCTION public.submit_inquiry(
  p_name      text,
  p_email     text,
  p_phone     text DEFAULT NULL,
  p_company   text DEFAULT NULL,
  p_service   text DEFAULT NULL,
  p_budget    text DEFAULT NULL,
  p_message   text DEFAULT NULL,
  p_source    text DEFAULT 'website',
  p_page_url  text DEFAULT NULL,
  p_honeypot  text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_hash text;
  v_ip_hash text;
BEGIN
  -- Honeypot: silently drop bot submissions (no row, no error oracle)
  IF p_honeypot IS NOT NULL AND btrim(p_honeypot) <> '' THEN
    RETURN NULL;
  END IF;

  -- Validation (mirrors frontend zod maxima; keep in sync with shared form schema)
  IF p_name IS NULL OR char_length(btrim(p_name)) < 2 OR char_length(p_name) > 200 THEN
    RAISE EXCEPTION 'invalid_name';
  END IF;
  IF p_email IS NULL OR p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR char_length(p_email) > 255 THEN
    RAISE EXCEPTION 'invalid_email';
  END IF;
  IF p_message IS NULL OR char_length(btrim(p_message)) < 1 OR char_length(p_message) > 5000 THEN
    RAISE EXCEPTION 'invalid_message';
  END IF;
  IF p_source NOT IN ('website','contact','quiz','custom_package','quote_calculator','newsletter') THEN
    RAISE EXCEPTION 'invalid_source';
  END IF;
  IF p_phone IS NOT NULL AND char_length(p_phone) > 20 THEN
    RAISE EXCEPTION 'invalid_phone';
  END IF;
  IF p_company IS NOT NULL AND char_length(p_company) > 200 THEN
    RAISE EXCEPTION 'invalid_company';
  END IF;
  IF p_service IS NOT NULL AND char_length(p_service) > 255 THEN
    RAISE EXCEPTION 'invalid_service';
  END IF;
  IF p_budget IS NOT NULL AND char_length(p_budget) > 100 THEN
    RAISE EXCEPTION 'invalid_budget';
  END IF;
  IF p_page_url IS NOT NULL AND char_length(p_page_url) > 2048 THEN
    RAISE EXCEPTION 'invalid_page_url';
  END IF;

  v_hash := md5(lower(btrim(p_email)) || ':' || btrim(p_message));

  -- Serialize identical submissions so the dedup check below is race-safe
  -- (lock is held until the calling transaction ends).
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_hash));
  -- Caller IP is available only when invoked via PostgREST headers in some setups;
  -- kept nullable so the RPC works from any caller. Rate-limit primarily by email+hash.
  v_ip_hash := NULL;

  -- Dedup: identical email+message within 24h returns the existing inquiry id
  SELECT id INTO v_id
    FROM public.leads
   WHERE md5(lower(btrim(email)) || ':' || btrim(message)) = v_hash
     AND created_at > now() - interval '24 hours'
   ORDER BY created_at DESC
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  -- Rate limit: max 5 submissions per email per 10 minutes
  IF (SELECT count(*) FROM public.inquiry_rate_limits
       WHERE email = lower(btrim(p_email)) AND created_at > now() - interval '10 minutes') >= 5 THEN
    RAISE EXCEPTION 'rate_limited';
  END IF;

  INSERT INTO public.leads (name, email, phone, company, service, budget, message, status, source, page_url)
  VALUES (
    btrim(p_name), lower(btrim(p_email)), p_phone, p_company, p_service,
    p_budget, btrim(p_message), 'new', p_source, p_page_url
  )
  RETURNING id INTO v_id;

  INSERT INTO public.inquiry_rate_limits (email, message_hash, ip_hash)
  VALUES (lower(btrim(p_email)), v_hash, v_ip_hash);

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_inquiry(text,text,text,text,text,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_inquiry(text,text,text,text,text,text,text,text,text,text) FROM anon, authenticated;
-- Option B: only the Edge Function (service-role client) may execute this RPC.
GRANT EXECUTE ON FUNCTION public.submit_inquiry(text,text,text,text,text,text,text,text,text,text)
  TO service_role;

-- CUTOVER STEP (Stage 5, after staging verification — DO NOT RUN YET):
-- REVOKE INSERT ON public.leads FROM anon, authenticated;
-- (service-role and this function, as table owner, are unaffected)
