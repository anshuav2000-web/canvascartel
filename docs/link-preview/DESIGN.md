# Link Preview Manager — Design (static preparation, not implemented)

New feature (master prompt Part 11). Route: `/admin/link-previews` (fits existing
admin routing). Design/branding preserved; admin UI reuses existing components,
storage (`site-assets` bucket, `link-previews/` prefix), and CMS patterns.

## Approach decision: build-time prerendering (fits Coolify/Docker SPA)

The app is a client-rendered SPA; social crawlers mostly don't run JS, so
metadata must exist in the **initial HTML**. Chosen approach (no framework rebuild):

1. `vite build` produces `dist/index.html` (SPA shell, as today).
2. A build-time script (`scripts/prerender-meta.mjs`, Stage 8/10) runs in the
   Docker builder stage **after** `vite build`, reads published metadata via the
   public anon REST API (RLS exposes only `status='published'` rows) plus fallbacks
   from the `seo`/`branding` sections, and writes per-route copies
   `dist/<route>/index.html` with replaced `<title>`, meta description, canonical,
   Open Graph, Twitter card, and JSON-LD (existing `DynamicMeta` logic reused
   server-side in the script). All values HTML-escaped.
3. nginx already resolves `try_files $uri $uri/ /index.html`, so
   `/about`, `/services/3`, `/projects/4`, `/blog/<slug>` serve their prerendered
   HTML directly; unknown routes still fall back to the SPA shell.
4. Client-side `DynamicMeta` remains for in-app navigation (progressive enhancement),
   corrected in Stage 9 to noindex admin/auth routes.

**Cache behaviour (honest limitation):** publishing in admin updates the DB
immediately (client-side nav sees it at once), but crawlers served by nginx see
new static metadata only after the next Docker build/redeploy regenerates the
prerender. The admin UI must say so, and give platform-debugger refresh
instructions (Facebook Sharing Debugger, LinkedIn Post Inspector, X Card
Validator, WhatsApp: re-share after cache expiry). Instant runtime metadata would
require an SSR/runtime layer — explicitly out of scope unless the owner asks.

**Fallback chain:** page-specific published row → global default row
(`page_path = '*'`) → existing `seo` section/defaults (current `DynamicMeta` defaults).

## Data model

Dedicated table `link_previews` (draft 010 in `docs/migrations-staging/`):
`page_path` unique (exact path; `'*'` = global default), title/description fields
for page + OG + Twitter, canonical, image URL + alt, `og_type`, `twitter_card`,
`locale`, `status ('draft'|'published')`, `created_by`/`updated_by` FKs, timestamps.
CHECKs: path shape, https-only canonical/image URLs, allowlisted og_type/card,
length caps. RLS: public (`anon`+`authenticated`) SELECT **published only**;
admins full CRUD via `has_role`; explicit grants mirroring draft 003/009 pattern.

## Admin UI spec (`/admin/link-previews`)

- Left: page list — Global Defaults card + known pages (Home, About, Services,
  each service `/services/<id>`, Projects, each project, Blog, each post,
  Contact, Careers, Quiz landing) derived from CMS data; per-row status badge
  (Inherited / Custom live / Draft).
- Right: editor form (all fields from Part 11A/B), image picker/upload
  (site-assets, with type/size validation + 1200×630 guidance + broken-image
  warning via `HEAD`/img onError), character guidance (title >60 and description
  >155–200 chars warn, never silently truncate), buttons: Save Draft / Publish /
  Unpublish / Restore Inherited (deletes override → falls back to global).
- Live previews (labelled "Preview — platforms may render differently"):
  WhatsApp-style, Facebook/Meta-style, LinkedIn-style, X/Twitter-style
  (summary vs summary_large_image by selected card type), updating on input.
- Publish banner: effect-timing honesty (next deploy) + cache-refresh instructions.

## Security

Admin-only via real role checks (Stage 4); publish is the only public exposure;
drafts never public (RLS); all prerender output escaped; page_path/canonical/
image schemes validated (`javascript:` etc. rejected at DB CHECK + UI + script);
audit via `created_by`/`updated_by` + updated_at trigger (draft 006 pattern).

## Acceptance mapping (Part 11I → evidence stage)

Tests 1–15 map to TEST-PLAN (new §12 on implementation): global inheritance,
override precedence, draft invisibility (anon REST + HTTP fetch of prerendered
route), initial-HTML assertions via `curl` with crawler user-agents, dynamic
project/blog routes, image public reachability, publish→rebuild→HTML change,
invalid URL rejection (UI + DB check), unauthorized edit denial (matrix),
cache headers on prerendered HTML (`no-cache`), editor live-update (Playwright).
Results reported from actual HTTP responses at Stage 8/9/12 — not screenshots alone.
