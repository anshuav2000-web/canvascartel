# API Inventory

There is no custom HTTP server. The API surface is: PostgREST (tables/views),
RPC functions, Storage, Supabase Auth, and 8 Edge Functions. "Now" = verified in
repo/live public checks. "Target" = approved post-staging design.

## 1. PostgREST table endpoints (`/rest/v1/<table>`)

| Endpoint | Methods used | Purpose | Auth now | Validation now | DB ops | Response now | Target |
|---|---|---|---|---|---|---|---|
| `site_content` | GET, POST(insert), PATCH(update) | CMS sections | GET: public (`true`); write: admin via `has_role` | none (JSONB shape unchecked) | SELECT by section; UPDATE/INSERT via `useSiteContent` | JSON rows; **0-row UPDATE returns success** | same + affected-row check + read-shape validation; secrets removed (→`integration_settings`) |
| `leads` | GET (admin), POST (forms), PATCH (status/notes) | inquiries | INSERT: anon `true`; SELECT/UPDATE: admin; DELETE attempted by old UI: **no policy** | client Zod only (varies by form; Quiz/LeadForm broken) | INSERT/SELECT[*]/UPDATE | JSON; errors swallowed → fake data in admin | INSERT via `submit_inquiry` RPC only; anon table INSERT revoked; admin CRUD incl. soft-delete; paginated |
| `job_openings` | GET public, CRUD admin | careers | GET active: public; admin all | client only | SELECT eq is_active order sort_order | JSON | same + index |
| `job_applications` | POST anon, GET/PATCH admin | applications | INSERT true; SELECT/UPDATE admin | client Zod | INSERT; SELECT; UPDATE status | JSON | status CHECK in DB |
| `webhook_logs` | GET/DELETE admin, INSERT (edge fn S; **policy also allows anon**) | webhook audit | SELECT/DELETE admin; INSERT anyone | none | INSERT by fn; SELECT last 50 | JSON | INSERT: service-role only (policy dropped); payload minimised |
| `profiles` | (frontend: none directly) | user profiles | own SELECT/UPDATE; admin SELECT | none | trigger-inserted | — | UPDATE `WITH CHECK`; own-role reads for UI gate |
| `user_roles` | (frontend: none — root defect) | RBAC | own SELECT; admin ALL | none | — | — | UI reads own row to set `isAdmin`; trigger inserts `user` row at signup |
| `integration_settings` (new) | GET/PATCH admin target | secrets | — (does not exist) | — | SELECT by key (admin), full (S) | — | RLS on; no anon policy |

## 2. RPC functions

| Function | Purpose | Now | Target |
|---|---|---|---|
| `has_role(_user_id,_role)` | RBAC predicate used by RLS + exposed via RPC | callable by any role (cross-user limited by internal guard) | keep; regression-test anon/U/D/S |
| `handle_new_user()` (trigger fn) | create profile on signup | profile only | + insert `user` role row (draft 002) |
| `update_updated_at_column()` (trigger fn) | timestamps | `search_path=''` ✔ | keep |
| `submit_inquiry(...)` (new, draft 004) | controlled DB insertion layer for inquiries (Option B) | — | SECURITY DEFINER; EXECUTE to **service_role only**; validates, honeypot, rate-limit/dedup; returns `{id}`. Sole caller: `submit-inquiry` Edge Function after Turnstile verification. Browser roles cannot execute it directly |

## 3. Storage (`/storage/v1/object/<bucket>/<path>`)

| Bucket | Ops used | Auth now | Target |
|---|---|---|---|
| `portfolio` (public) | GET public; POST/PUT/DELETE admin | `has_role` admin | same (works once role rows exist) |
| `site-assets` (public) | GET public; POST/PUT/DELETE admin (logos, favicons, OG, popup/loading images) | `has_role` admin | same |
| `resumes` (private) | POST anon (≤5 MB, pdf/doc/docx bucket limits); GET/signed-download admin | INSERT: anyone, any path; SELECT: admin | same + path convention `applications/<uuid>/<file>`; add admin DELETE for cleanup; orphan-cleanup in app flow |

## 4. Supabase Auth (`/auth/v1`)

| Endpoint (via supabase-js) | Purpose | Now | Target |
|---|---|---|---|
| `signInWithPassword` | admin sign-in | works if user exists; UI gate fake (see matrix) | real role resolution; fail-closed |
| `signUp` | account creation | **open to anyone**; profile trigger only | stays open **until admin verified** (owner gate), then disabled in dashboard/Auth config |
| `resetPasswordForEmail` + `updateUser` | recovery | code checks `type=recovery` ✔; depends on dashboard redirect allowlist (unverified) | verify allowlist; min-length 12 |
| `signOut`, `getSession`, `onAuthStateChange` | session | localStorage persist + auto-refresh; double-set race in `useAuth` | single source of truth; same storage model |

## 5. Edge Functions (`/functions/v1/<name>`, Deno) — current → target

Common now: `verify_jwt=false` for **all 8** (`supabase/config.toml`), CORS `*`,
no caller authentication, no input schema validation (`req.json()` cast),
inconsistent errors, `error.message` echoed to caller.

| Function | Purpose | Method | Auth now → target | Validation now → target | DB ops | Response now → target |
| `submit-inquiry` (new, Stage 5 Option B) | **sole public inquiry entry**: Turnstile Siteverify → `submit_inquiry` RPC → webhook/email notifications | POST | — (does not exist) → public endpoint (`verify_jwt=false` required for anon visitors) but **no acceptance without valid single-use Turnstile token**; privileged ops via service-role client inside the function | token presence/format, field length caps, source allowlist → RPC re-validates (defense in depth) | RPC submit_inquiry (S); SELECT integration_settings (S); INSERT webhook_logs (S) | — → `{success:true,id,notified:{webhook,email}}` 200 after persistence; 400 missing token/invalid fields; 403 failed token; 429 rate-limited; 502 Siteverify down (fail-closed). Draft: `docs/stage5-inquiry/` |
| `send-webhook` | POST/GET caller-supplied URL, log to `webhook_logs` (service-role client) | POST | none → admin (test) / internal-secret (system) | none; accepts **any URL (SSRF)** → URL from `integration_settings`, https-only, private-IP block, timeout | INSERT webhook_logs (S) | `{success,error}` 200 even on downstream failure → 502 with `{success:false,error:{code,message}}` |
| `send-lead-notification` | Resend: admin + lead emails | POST | none → internal-secret only | none; **raw HTML interpolation** → Zod + escapeHtml | none | 200 `{success:true}` even if Resend rejects (`{error}` unchecked) → 502 on Resend error |
| `send-application-notification` | Resend: HR + applicant emails | POST | none → internal-secret only | none; raw HTML → Zod + escape | none | same false-success → same fix |
| `generate-sitemap` | XML sitemap from `sitemap`+`services`+`portfolio` sections | GET/POST | public (intended) → keep public | n/a (reads DB) | SELECT site_content (anon) | `text/xml`; `.single()` → 500 if row missing; IDs unescaped → `maybeSingle` + XML escape |
| `generate-robots` | robots.txt from `robots`+`sitemap` sections | GET/POST | public → keep public | n/a | SELECT (anon) | `text/plain`; same `.single()` issue → same fix |
| `analyze-seo` | SEO scores from sections; stores `seo_analysis` | POST | none → **admin only** | n/a | SELECT (anon); **UPSERT as anon → silently RLS-denied** → store via service-role after admin check | JSON `{success,overallScore,...}` with **simulated** fields (hasH1 assumed) → honest metrics or remove |
| `ping-search-engines` | pings Google/Bing, stores `ping_logs` | POST | none → **admin only** (or retire — endpoints deprecated) | n/a | SELECT; UPSERT anon → silently denied → service-role | JSON; "success" even though storage failed → honest result |
| `gsc-indexing-status` | Google URL Inspection via service account | POST | none → **admin only** | `GOOGLE_SERVICE_ACCOUNT_JSON` secret (presence unverified) | SELECT (anon) | JSON; 500 with message if secret missing → documented 503 |

Frontend callers: Contact (`send-lead-notification` from browser — to be removed),
Career (`send-application-notification` + `send-webhook` via `useCareerWebhook`),
admin WebhookSettings/CareerSettings (direct browser `fetch` to webhook URL for
tests — to be replaced by admin-only edge call), GenerateSitemapRobots
(sitemap/robots), SEOTools (analyze/ping/gsc). **No frontend call currently sends
a user JWT that any function verifies** — because all functions have `verify_jwt=false`.
