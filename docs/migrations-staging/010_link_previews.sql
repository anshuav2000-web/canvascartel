-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 010: Link Preview Manager (master prompt Part 11).
-- Dependencies: has_role() (migration 1); update_updated_at_column() (migration 1);
-- set_updated_by() trigger fn from 006 (optional, applied after 006).
-- page_path = '*' is the reserved GLOBAL DEFAULT row (one row, unique).
-- Public access: SELECT published rows only (drafts are never public).

CREATE TABLE IF NOT EXISTS public.link_previews (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_path          text NOT NULL UNIQUE
                     CHECK (page_path = '*' OR (page_path LIKE '/%' AND char_length(page_path) <= 300)),
  page_title         text CHECK (char_length(page_title) <= 300),
  meta_title         text CHECK (char_length(meta_title) <= 300),
  meta_description   text CHECK (char_length(meta_description) <= 1000),
  canonical_url      text CHECK (canonical_url IS NULL OR canonical_url ~ '^https://'),
  og_title           text CHECK (char_length(og_title) <= 300),
  og_description     text CHECK (char_length(og_description) <= 1000),
  og_image_url       text CHECK (og_image_url IS NULL OR og_image_url ~ '^https://'),
  og_image_alt       text CHECK (char_length(og_image_alt) <= 500),
  og_image_width     int,
  og_image_height    int,
  og_type            text NOT NULL DEFAULT 'website'
                     CHECK (og_type IN ('website', 'article', 'product', 'profile')),
  twitter_card       text NOT NULL DEFAULT 'summary_large_image'
                     CHECK (twitter_card IN ('summary', 'summary_large_image', 'app', 'player')),
  twitter_title      text CHECK (char_length(twitter_title) <= 300),
  twitter_description text CHECK (char_length(twitter_description) <= 1000),
  twitter_image_url  text CHECK (twitter_image_url IS NULL OR twitter_image_url ~ '^https://'),
  twitter_image_alt  text CHECK (char_length(twitter_image_alt) <= 500),
  locale             text NOT NULL DEFAULT 'en_IN' CHECK (char_length(locale) <= 20),
  site_name          text CHECK (char_length(site_name) <= 200),
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.link_previews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.link_previews FROM PUBLIC;
REVOKE ALL ON public.link_previews FROM anon;
GRANT SELECT ON public.link_previews TO anon, authenticated; -- RLS gates rows
GRANT INSERT, UPDATE, DELETE ON public.link_previews TO authenticated; -- RLS gates to admins
GRANT ALL ON public.link_previews TO service_role;

-- Public: published metadata only (drafts invisible to anon AND non-admin users)
DROP POLICY IF EXISTS "Published link previews are public" ON public.link_previews;
CREATE POLICY "Published link previews are public"
  ON public.link_previews FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

-- Admins: full management (all rows incl. drafts)
DROP POLICY IF EXISTS "Admins can manage link previews" ON public.link_previews;
CREATE POLICY "Admins can manage link previews"
  ON public.link_previews FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::app_role));

CREATE INDEX IF NOT EXISTS link_previews_status_idx ON public.link_previews (status);

DROP TRIGGER IF EXISTS update_link_previews_updated_at ON public.link_previews;
CREATE TRIGGER update_link_previews_updated_at
  BEFORE UPDATE ON public.link_previews
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Optional (requires 006): populate updated_by from auth.uid() on insert/update
DROP TRIGGER IF EXISTS set_link_previews_updated_by ON public.link_previews;
CREATE TRIGGER set_link_previews_updated_by
  BEFORE INSERT OR UPDATE ON public.link_previews
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_by();
