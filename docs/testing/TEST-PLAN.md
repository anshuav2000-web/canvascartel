# Automated Regression Test Plan

Rule (owner instruction): **no feature is reported fixed unless its tests pass.**
All DB/API tests run against the **staging** project only. Production verification
is read-only smoke checks after owner-approved promotion. There are currently
**no automated tests** in the repo (`package.json` has no test script) — Stage 2/3
introduces the harness.

## Stack proposal
- **Unit/component:** Vitest + Testing Library (zod schemas, shared inquiry form, DynamicMeta noindex logic, route guards with mocked auth).
- **API/DB integration:** Vitest/node scripts against staging using three keys
  (anon, a staging non-admin user, a staging admin user) + service-role for
  assertions/cleanup. Never run against production.
- **E2E:** Playwright (chromium) — critical journeys below.
- **Static gates in CI/Docker build:** `tsc --noEmit`, ESLint, `vite build`.
- **Security checks:** `npm audit`, plus scripted authorization matrix (§3).

## 1. Inquiry → admin workflow (critical path)
1. Submit contact form (valid) → row in staging `leads` with `source='contact'`, status `new`; admin list shows it; detail dialog opens; notes save persists (re-read from DB); status transitions persist; soft-delete hides from list but row remains with `deleted_at`.
2. Submit quiz / package builder / quote-calculator / newsletter-candidate sources → each persists with correct `source` and encoded answers; quote estimate matches displayed total.
3. Validation: invalid email, over-length fields, missing required → rejected client-side **and** RPC/DB-side (direct PostgREST/RPC call with anon key bypassing UI: must fail).
4. Spam controls: honeypot filled → no row (or silent-drop per RPC design); rapid repeat submissions → rate-limited/deduped (second identical within window returns existing/429 per design); direct table INSERT as anon → denied after cutover.
5. Notification resilience: with webhook endpoint down (staging test URL returning 500) → inquiry still persisted + visible in admin; failure surfaced in logs/admin, **not** shown as success to the user beyond "received" (DB-first semantics); email function failure (bad Resend key in staging) → inquiry intact, error logged.
6. No fake data: empty DB → admin shows genuine empty state; DB error (kill staging query via bad key) → error state, never sample rows/stats.
7. **Option B v2 — no CAPTCHA (Stage 5):** valid payload → persisted via Edge Function; invalid types/oversized fields → 400, no row; body >32 KB → 413; honeypot filled → 200 silent drop, no row; duplicate submission (same email+message) → same inquiry id, single row, **no second webhook/email** (already-sent skip); 6th distinct submission within 10 min → 429 (RPC limiter) and >30 attempts/IP/10min → 429 (edge limiter); direct RPC `submit_inquiry` with anon/authenticated keys → denied (404/403); direct `leads` INSERT after cutover → denied. **n8n:** success → workflow receives payload with lead id once; timeout (test endpoint delays >10s) and 500-failure → inquiry persisted, `notified.webhook=false`, outbox pending for processor retry, no duplicate lead on retry. **Resend failure** (invalid key in staging edge env) → 200 persisted, `notified.email=false`, outbox pending.
8. **CORS ≠ auth + validation (check 1):** curl with no Origin and no token → 400 (not silently allowed/blocked by CORS); forged Origin + invalid token → 403; body >32 KB → 413; `name` as array/object → 400 no row; unknown extra fields → ignored, valid submission still persists; malformed/non-http `page_url` → 400; token length out of bounds → 403.
9. **Edge abuse protection (check 2):** 31 rapid attempts from one staging IP → 429 at threshold, before Siteverify spend (assert no `submit_inquiry` rows); per-email threshold likewise; second distinct IP unaffected; verify staging logs show `x-forwarded-for` matching the test client (header-trust check); limiter table made unavailable → 502 fail-closed, no row.
10. **Notification retry (check 3):** staging webhook 500 → lead persisted exactly once, outbox `webhook=pending attempts=1`; endpoint flipped to 200 → processor delivers, outbox `sent`, lead count still 1, receiver got one delivery with lead id; email channel same with Resend staging; exhaust retries → `failed` visible in admin; manual retry succeeds; run two processors concurrently → single delivery (SKIP LOCKED).
11. **Secret consumers (check 4):** after legacy key-strip on staging — anon GET `site_content` sections shows no `webhookUrl`/`adminEmail` keys; browser network capture for contact/quiz/career/package submits shows no direct n8n fetch (Supabase calls only); built frontend bundle grep contains no n8n/ngrok host; admin settings save/test still works via server path.

## 2. Authentication & authorization
1. Admin sign-in (staging admin) → lands `/admin`, network shows own `user_roles` read, `isAdmin=true`.
2. Non-admin sign-in (staging user) → `/admin/*` blocked (403/redirect with message); direct URL entry blocked.
3. Anonymous → `/admin/*` redirects to `/auth`.
4. Invalid credentials → generic error; no session.
5. Sign-out → session cleared; back-button/direct URL → blocked.
6. Session expiry: staging session with short TTL → refresh works; after expiry → treated as anonymous.
7. Password reset (staging mailbox) → link lands on `/reset-password` with recovery session; set new password; old password rejected; forced sign-out honoured.
8. Signup state per owner gate: **before** admin verification stays as-is (documented); **after** owner-approved disable → signup endpoint/UI honestly reports closed.
9. Password policy: <12 chars rejected client + server.

## 3. Authorization matrix (scripted, staging) — AUTHORIZATION-MATRIX.md cells
For each resource × {anon, non-admin, admin}: assert allow/deny exactly per
target matrix, including: `site_content` (public sections readable by anon;
`integration_settings` unreadable by anon/U), `leads` table INSERT denied for
all browser roles post-cutover, RPC submit allowed for anon with validation,
`webhook_logs` anon INSERT denied, `resumes` anon upload allowed only to
conventional path prefix, edge functions: anon → 401/403 on admin/internal fns,
admin JWT → 200 on test-webhook/SEO tools, wrong-secret internal call → 403,
SSRF attempts (URL=`http://169.254.169.254/`, `http://localhost/...`) → blocked,
email fn with forged recipients → 403 without internal secret.

## 4. Content publishing & uploads
1. Admin edits each CMS section (all 20 routes) → save → public page reflects change (re-read) → `updated_by` populated; non-admin save attempt (direct API) → denied **and** UI reports failure (no fake success).
2. Image upload to `portfolio`/`site-assets` as admin → public URL loads; as anon/U → denied.
3. Resume upload as anon (valid pdf ≤5 MB) → application row + admin signed download succeeds; wrong mime / >5 MB → rejected; failed DB insert after upload → no orphan (cleanup verified by listing bucket staging).
4. Job openings CRUD → public career page reflects active list only.

## 5. Edge Functions & APIs
Per API-INVENTORY target column: status codes for 200/400/401/403/429/502,
response shape `{success,...}`, Resend-failure path (staging invalid key → 502,
inquiry intact), sitemap/robots XML well-formed (parse in test) with real DB IDs,
analyze-seo honesty (no simulated fields), gsc fn without secret → documented 503.

## 6. Frontend routes & SEO/perf checks
1. Playwright: every public route loads (200, no console errors), every nav/footer/CTA link resolves, mobile+desktop layouts (§8 stage), theme toggle flips and persists with dark default, homepage sections render from staging content.
2. Dead-route audit: `/blog`, `/blog/<slug>` (if implemented), `/work`, `/services`, `/services/<id>` (valid + invalid → 404 page), `/projects/<id>` invalid → 404, `/n8n-automation` canonical/redirect behaviour.
3. SEO assertions (prerendered HTML): unique title/description per public page, canonical self-reference, OG tags, admin/auth/reset pages `noindex`, sitemap contains only real URLs with sane lastmod, robots disallows `/admin/`+`/auth`, no fabricated rating in JSON-LD, images have alt attributes.
4. Perf budgets (staging build): initial JS gzip under agreed budget after splitting (measure, don't assert blindly — record baseline 510 KB gzip single-chunk now), fonts via `<link>`, no PageLoader on route changes post-boot, Lighthouse on `/`, `/services`, `/contact` (record scores; CLS from images with dimensions).

## 7. Deployment verification (Coolify, after promotion approval)
Docker build with build-args → site loads with **no `.env` in context**; SPA
fallback on deep links; `/sitemap.xml`+`/robots.txt` served correctly; security
headers present; inquiry end-to-end on production **only with owner-approved test
submission** (then delete/annotate the test row); rollback drill documented
(previous image tag redeploy; migrations are additive — rollback notes per file
in `migrations-staging/README.md`).

## Execution order
Harness + §3 matrix first on staging (Stage 2/3) → §1/§4/§5 per stage →
§2 Playwright auth journeys (Stage 3) → §6 SEO/perf (Stage 9) → §7 (Stage 10).
Each stage report lists: tests executed, pass/fail counts, remaining issues.
