# Feature → Data → Authorization Mapping

Legend: **Now** = verified in current code/live public data. **Target** = approved design after staging. Roles: A=anon, U=authenticated non-admin, D=admin (`user_roles.role='admin'`), S=service_role (Edge Functions only).

| Frontend feature | Operation | Backend (now) | Policy (now) | Target backend | Target roles |
|---|---|---|---|---|---|
| Header/footer, nav links | read | `site_content` section `header-footer` (fallback: code defaults) | public SELECT | same | A/U/D read |
| Branding logo/favicon/site name | read | `site_content/branding` | public SELECT | same | A/U/D read |
| Branding/logo uploads (admin) | write | Storage `site-assets` + `site_content/branding` | admin write via `has_role` | same | D write |
| Homepage hero/CTA/sections | read | `site_content/homepage` (no live row → defaults) | public SELECT | same + shape validation on read | A/U/D read |
| Services listing (home bento) | read | `site_content/services` | public SELECT | same | A/U/D read |
| `/services` page | read | **hardcoded fake projects in `Services.tsx` (WorkPage)** | n/a | Real services listing from `site_content/services`; portfolio grid moves to `/work` from `portfolio` section | A/U/D read |
| Service detail `/services/:id` | read | `site_content/services` find by id; missing → client redirect to `/services` | public SELECT | same + proper 404 page | A/U/D read |
| N8n automation page | read | static component (`N8nAutomation.tsx`), CMS-independent | n/a | same (inherits design) | A/U/D read |
| Projects listing | read | `site_content/portfolio` | public SELECT | same; `<img>` with alt/lazy/dimensions | A/U/D read |
| Project detail | read | `site_content/portfolio` find by id | public SELECT | same + 404 | A/U/D read |
| About page | read | `site_content/about` (no live row → defaults) | public SELECT | same | A/U/D read |
| Contact info + form | read / submit | `site_content/contact` read; **direct `leads` INSERT**; webhook direct-fetch; email fn if `adminNotificationEmail` set | INSERT true (A); SELECT/UPDATE D | `submit_inquiry(source='contact')` RPC → DB row → server-side webhook/email | A submits via RPC only; D reads |
| Quiz ("Find Your Service") | submit | direct `leads` INSERT with **non-existent columns** → always errors, UI still success | INSERT true (but schema rejects) | `submit_inquiry(source='quiz')` via shared form; mounted on home | A submits; D reads |
| PackageBuilder | submit | direct `leads` INSERT (valid columns) — component currently unmounted | INSERT true | `submit_inquiry(source='custom_package')`; mounted per design | A submits; D reads |
| QuoteCalculator | interact / submit | **no persistence**; fake WhatsApp success; frozen total; syntax errors | n/a | estimate computed live; buttons → WhatsApp deep-link with estimate text **and/or** `submit_inquiry(source='quote_calculator')` with selection summary | A submits optionally; D reads |
| LeadForm (legacy) | submit | unmounted, uncompilable, wrong columns, impossible budget validation | INSERT true | **deleted** — replaced by shared inquiry form component | — |
| Blog listing/detail | read | **hardcoded posts, no route, dead `/blog/*` links, no backend** | n/a | Route `/blog` preserved; content from `site_content/blog` section (new section, admin-editable) or static content module; detail pages real or read-more removed; newsletter CTA → contact or real `source='newsletter'` inquiry | A/U/D read; D edits |
| Career page — job list | read | `job_openings` where `is_active` | public SELECT (active) + admin all | same (+ index) | A read active; D CRUD |
| Career application | upload + submit | Storage `resumes` INSERT (anon) then `job_applications` INSERT (anon true); webhook via edge fn; email fn if configured | INSERT true (A); SELECT/UPDATE D; resumes SELECT D | same flow via validated path; orphan cleanup on insert failure; `job_opening_id` FK | A submits; D reads/downloads |
| Popup offer | read | `site_content/popup-offer` | public SELECT | same | A/U/D read |
| Page loader settings | read | `site_content/loading-page` (+branding) | public SELECT | same | A/U/D read |
| SEO meta (title/desc/OG/schema) | read | `site_content/seo` + services/portfolio for detail pages, applied client-side | public SELECT | build-time prerender from same sections (Stage 9) | A/U/D read |
| GA + GSC verification | read | `site_content/seo` (`googleAnalyticsId`, `googleSearchConsoleId`) injected client-side | public SELECT | same (IDs are public identifiers) | A/U/D read |
| Sitemap / robots | generate | Edge fns `generate-sitemap`, `generate-robots` (public) — **not wired to domain on Docker**; static stale files win | verify_jwt=false (intended public) | build-time generation from DB snapshot served by nginx; or nginx proxy to functions (Stage 10 decision in deployment proposal) | A read |
| Admin dashboard stats | read | `leads` status counts — **fake fallback 12/5/4/3 on empty/error** | SELECT D | same query, real zero/error states, no fake data | D only |
| Admin leads list/detail/status/notes/delete | CRUD | `leads` SELECT/UPDATE (status, notes); DELETE attempted by page UI | SELECT/UPDATE D; **DELETE: no policy → denied** | consolidated UI; server search/filter/pagination; DELETE policy + soft-delete | D only |
| Admin applications | read/update/download | `job_applications` SELECT/UPDATE status; `resumes` signed download | SELECT/UPDATE D | same + status CHECK | D only |
| Admin CMS editors (homepage/about/services/content/contact/branding/header-footer/popup/loading/logo) | create/update | `site_content` upsert-by-select-then-write via `useSiteContent`; uploads to `site-assets`/`portfolio` | write D via `has_role` (0-row silent success if not D) | same + affected-row verification + `updated_by` + read-shape validation | D write; A/U/D read sections |
| Admin projects manager | CRUD | `site_content/portfolio` + Storage `portfolio` | D write | same | D write |
| Admin SEO settings | update | `site_content/seo` (+ OG upload `site-assets/seo`) | D write | same | D write |
| Admin SEO tools | invoke | Edge fns `analyze-seo`, `ping-search-engines`, `gsc-indexing-status`; reads `seo_analysis`/`ping_logs` sections | fns verify_jwt=false; anon upserts silently fail | fns admin-only (verify_jwt + role check); service-role result storage; fake metrics removed | D invoke only |
| Admin sitemap/robots editor + generator | update/invoke | `site_content/sitemap|robots`; fns generate (display only) | D write; fns public | editor D; generation wired to serving (Stage 10) | D editor; A read result |
| Admin webhook settings | update/read logs/test | `site_content/webhook_settings` (secret, **public read now**); `webhook_logs` SELECT/DELETE; test = direct browser fetch | D write; logs INSERT true (anyone) | settings → `integration_settings` (D select, S write/read); test via admin-only edge fn; logs S-insert only | D settings/logs; A none |
| Admin career settings | update/test | `site_content/career_settings` (adminEmail + webhookUrl, **public read now**) | D write | → `integration_settings` | D only |
| Auth: sign-in/out, signup, reset | identity | Supabase Auth; `profiles` via trigger; `user_roles` **never populated** | signup open to anyone (owner: keep until admin verified) | real role check in UI; signup disabled **after** admin verification (owner gate) | A signup (until gate); D admin |
| Contact/career email notifications | send | Edge fns with Resend; caller supplies recipients/content (unauthenticated) | public | internal-secret server-to-server only; escaped templates; verified sender | S only |

## Missing database functionality (gaps to close in staging migrations)

1. `user_roles` population (trigger + one-time admin bootstrap) — blocks all admin writes.
2. `integration_settings` table for secrets (webhook URLs, admin emails).
3. `leads.source/page_url`, status enum expansion, CHECKs, indexes, soft-delete, DELETE policy.
4. `submit_inquiry()` RPC + rate-limit/dedup storage (`inquiry_rate_limits` in draft 004).
5. `job_applications.status` CHECK + `job_opening_id` FK.
6. `webhook_logs` anon-INSERT removal + payload minimisation.
7. Blog content section (`site_content` section `blog`) — new, additive.
8. Audit columns population (`status_changed_at/by`, `updated_by`).
