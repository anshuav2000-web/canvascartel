# Admin Route → Feature Mapping (all 20 routes)

Common platform defects affecting most routes (fix once, centrally, in Stage 7):
`useSiteContent.updateContent` UPDATE path does not verify affected rows — an
admin without a `user_roles` row (or any RLS denial) sees "Content saved
successfully" while nothing persists; query errors silently fall back to code
defaults, masking DB/permission failures; `updated_by` is never populated.

| # | Route | Page component | Backend | CRUD | Known defects | Repair stage |
|---|---|---|---|---|---|---|
| 1 | `/admin` | `Dashboard.tsx` → `DashboardStats`, `LeadTable`, `SEOQuickActions`, `IconBrowser` | `leads` SELECT (counts + latest); sections `seo/robots/sitemap` reads | R | Stats fake fallback (12/5/4/3); LeadTable **fake leads on empty/error**; status update toasts success on 0-row | 3, 5, 7 |
| 2 | `/admin/leads` | `Leads.tsx` (+ unused `LeadDetailDialog` here) | `leads` SELECT/DELETE | R, D(attempt) | Wrong schema types (business_type/service_needed/numeric budget; statuses not in enum); search crashes on real rows (`undefined.toLowerCase`); View/Edit are no-ops; Business `<Select>` empty/no-op; DELETE has no RLS policy; fake leads incl. invalid uuids `1`,`2` | 5, 7 (consolidate into LeadTable) |
| 3 | `/admin/branding` | `Branding.tsx` | section `branding`; upload `site-assets` | C/U | 0-row silent save risk; favicon/logo URLs public | 7 |
| 4 | `/admin/seo` | `SEO.tsx` | section `seo`; OG upload `site-assets/seo` | C/U | Same save-verification defect; GA/GSC IDs editable (public IDs, ok) | 7 |
| 5 | `/admin/header-footer` | `HeaderFooter.tsx` | section `header-footer` | C/U | Nav links are free-text paths — can point to dead routes (no validation vs route table); social URLs unvalidated (`#` defaults) | 7 (path allowlist validation) |
| 6 | `/admin/homepage` | `Homepage.tsx` | section `homepage` (**no live row**) | C/U | First save = INSERT (throws properly on RLS deny — inconsistent with update path); hero/CTA defaults in code | 7 |
| 7 | `/admin/about` | `About.tsx` | section `about` (**no live row**) | C/U | Same INSERT-path behavior | 7 |
| 8 | `/admin/services` | `Services.tsx` | section `services`; gallery uploads `portfolio` | C/U | Service IDs generated as timestamps (live: `1769159921078`) — sitemap/SEO must use real IDs; features/gallery shape unvalidated on read | 7, 9 |
| 9 | `/admin/contact` | `Contact.tsx` | section `contact` (incl. `adminNotificationEmail`) | C/U | Email field feeds browser-called edge fn (target: server-side only) | 6, 7 |
| 10 | `/admin/content` | `Content.tsx` | sections `services` + `portfolio` (dual editor) | C/U | Overlaps routes 8/11 (two UIs for same data — consolidate or clearly scope) | 7 |
| 11 | `/admin/projects` | `Projects.tsx` → `ProjectsManager` | section `portfolio`; uploads `portfolio` bucket | C/U/D(images) | Image delete vs section consistency; shape validation | 7 |
| 12 | `/admin/popup-offers` | `PopupOffers.tsx` | section `popup-offer`; uploads `site-assets` | C/U | Display logic in `PopupOffer.tsx` (frequency/targeting in code) | 7 |
| 13 | `/admin/loading-page` | `LoadingPage.tsx` | section `loading-page` (+ reads `branding`); uploads `site-assets` | C/U | Settings applied on every route change by PageLoader (UX) | 8 |
| 14 | `/admin/logo` | `Logo.tsx` | section `branding` (logo fields); uploads `site-assets` | C/U | Overlaps route 3 (branding) — two editors for one section | 7 |
| 15 | `/admin/webhook-settings` | `WebhookSettings.tsx` | section `webhook_settings` (**secret, public-read now**); `webhook_logs` SELECT/DELETE; test sends = direct browser fetch | C/U/D(logs) | Secret exposure; test-webhook from browser leaks URL + bypasses logging fn; logs may be poisoned (anon INSERT) | 4, 6, 7 |
| 16 | `/admin/sitemap-robots` | `SitemapRobots.tsx` | sections `sitemap`, `robots` | C/U | Saved settings don't reach domain on Docker deploy (static files win) | 9, 10 |
| 17 | `/admin/seo-tools` | `SEOTools.tsx` | invokes `analyze-seo`, `ping-search-engines`, `gsc-indexing-status`; reads sections `seo_analysis`/`ping_logs`/`gsc_indexing_status` (defaults null → empty UI) | invoke | All 3 fns unauthenticated; result-storage silently fails (anon upsert); analyze metrics simulated; ping endpoints deprecated; GSC secret unverified | 6, 7 |
| 18 | `/admin/applications` | `Applications.tsx` → `ApplicationTable` | `job_applications` SELECT/PATCH status; `resumes` download | R/U | Status TEXT unconstrained in DB (UI values enforced only in UI); 0-row update toasts success; resume orphan files on failed inserts | 4, 7 |
| 19 | `/admin/career-settings` | `CareerSettings.tsx` | section `career_settings` (adminEmail+webhookUrl, **public-read now**); test = direct fetch | C/U | Secret exposure (same class as 15) | 4, 6, 7 |
| 20 | `/admin/job-openings` | `JobOpenings.tsx` | `job_openings` full CRUD (direct table) | C/R/U/D | Soundest admin page; needs role row to function | 3, 7 |

Sidebar extras: `GenerateSitemapRobots` (invokes generate fns, shows links — does
not publish files to the domain on Docker), `IconBrowser` (static, no backend).

## Blog — purpose determination (owner: preserve, do not delete)

`src/pages/Blog.tsx` is an intended **"Blog & Insights"** listing page: it is
listed in `public/sitemap.xml`, has authored post cards (3 hardcoded posts,
Unsplash images), and links to `/blog/ai-revolution`, `/blog/branding-mistakes`,
`/blog/social-media-guide`. It was never finished: no `/blog` route in
`App.tsx`, no detail pages/routes for read-more links, no CMS/DB backing, and the
"Subscribe Now" CTA links to `/contact` (no newsletter mechanism). Nav defaults
don't include Blog. **Determination: intended feature, unfinished.** Stage 8:
add `/blog` route; back content with a new `site_content` section `blog`
(admin-editable via existing CMS pattern) or a typed static content module;
implement detail pages (`/blog/:slug`) or remove read-more links until posts
exist; newsletter CTA becomes a real `submit_inquiry(source='newsletter')` or is
relabelled to Contact. Remove nothing without owner confirmation of content.

## QuoteCalculator — intended functionality audit (owner: keep)

Intended: interactive instant estimate — pick services (priced at min/max
midpoint), project-size slider (₹5,000/page), rush urgency (×1.3), animated
total, then act via "Send Quote via WhatsApp" / "Book a Call".
Defects (verified): file does not parse (`x.toFixed` numeric-literal syntax,
lines 67/70/72 cascading); imports `Label` from non-existent barrel
`@/components/ui`; uses `Zap/TrendingUp/Rocket/Video/Camera/Workflow` and
`useSpring` without importing them; displayed total is `useState(total)`
initialised once — **never updates** when inputs change; urgency state has **no
UI control**; both CTA buttons only flip a fake "✓ Quote sent via WhatsApp!"
message (no wa.me link, no inquiry persisted).
Repair (Stage 8): fix imports/syntax, live total via `useSpring(total)`, render
urgency toggle, WhatsApp button → `wa.me` deep link with estimate summary and/or
`submit_inquiry(source='quote_calculator')` persisting the selection; Book a
Call → contact inquiry. Pricing constants remain code-level business data
(documented) unless owner wants them CMS-driven.

## Quiz / PackageBuilder repair targets (owner: keep)

- Quiz: route it (home section per dead `Home.tsx` layout intent, preserving
  current homepage design — placement decision in Stage 8), rewrite submission
  through shared inquiry form (`source='quiz'`, answers encoded into
  `service`/`message`/`budget`), honest error state (no fake success), drop fake
  `quiz@cannvasartel.com` email.
- PackageBuilder: mount (placement per Stage 8), submit via shared form
  (`source='custom_package'`), add email-format validation.
- LeadForm: delete (superseded by shared component; uncompilable).
