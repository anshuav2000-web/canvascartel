# Stage 4 + 5 Implementation Report (staging only)

Production untouched throughout. All database changes on the self-hosted staging
instance via SSH tunnel (identity asserted 10.0.11.4 per session). No secrets printed.

## Stage 4 — Admin authentication & authorization: IMPLEMENTED + TESTED (staging)
### Code changes
- `src/hooks/useAuth.tsx` — **real role verification**: `isAdmin` now queries
  `user_roles` (`role='admin'` for the signed-in user; RLS own-row read), fail-closed
  on error/empty; removed hardcoded `setIsAdmin(true)` and the setTimeout race;
  loading resolves only after the role check; signOut clears local state.
- `src/components/ProtectedRoute.tsx` — enforces `requireAdmin`: non-admin
  authenticated users get an explicit Access Denied screen (sign-out / back-to-site),
  never admin children; anonymous → `/auth`.
- `src/pages/Auth.tsx` — login-only UI (public sign-up removed; accounts are
  admin-provisioned), password minimum 12. `src/pages/ResetPassword.tsx` — minimum 12.
  (Server-side signup disable remains a dashboard/production-promotion gate; staging
  Auth still accepts signups — UI simply no longer offers it.)
- No service-role key anywhere in frontend code/bundle (staging build grep: client
  config comes from `VITE_SUPABASE_*` env; bundle contains staging host, no service key).

### Staging test users (created for verification; credentials only in local gitignored file)
Created via Auth API: admin + ordinary user (trigger assigned `user` role; admin role
inserted for admin; both confirmed in staging auth DB as test setup). **Not production accounts.**

### Tests (actual results)
| Test | Result |
|---|---|
| Admin sign-in (password grant) | ✔ OK (after staging email confirmation of test users) |
| Ordinary user sign-in | ✔ OK |
| `user_roles` visibility | Admin token sees `user,user,admin` (all rows via admin policy); user token sees only own `user` ✔ |
| Leads visibility with seeded test leads | Admin **5 rows**, ordinary user **0 rows** ✔ (RLS proven end-to-end) |
| Anonymous leads/integration/notifications | Denied (404/401 pattern from final audit) ✔ |
| Browser logout / session-expiry UI flow | Not executed (no browser harness yet) — API-level sign-in/out paths verified; UI test pending Playwright/manual |
| TypeScript / lint (changed files) | tsc: **0 new errors** (38 pre-existing in dead files unchanged); ESLint changed files: **0 errors**, 1 pre-existing-style warning (useAuth fast-refresh export pattern) |

## Stage 5 — Secure inquiry (Option B): DB layer TESTED ✔ · Edge/Turnstile BLOCKED on secrets+deploy
### Implemented in code
- `supabase/functions/submit-inquiry/index.ts` — deployable copy of the reviewed draft
  (Siteverify fail-closed, HMAC attempt limiter via RPC, body cap 32KB, field validation,
  honeypot, service-role RPC, webhook→integration_settings + Resend with Idempotency-Key,
  outbox bookkeeping). Registered in `supabase/config.toml` (`verify_jwt=false` — visitors are anonymous; Turnstile is the gate).
- `src/components/Turnstile.tsx` (new) — explicit widget, fresh token per attempt
  (reset after every submit), honest "not configured" notice when site key absent.
- `src/pages/Contact.tsx` — browser now calls **only** the Edge Function
  (direct table insert, browser webhook fetch, and browser-invoked email function removed);
  Turnstile widget above submit; error mapping for rate_limited/turnstile codes.
- `.env.example` documents `VITE_TURNSTILE_SITE_KEY`; `.env.staging.edge.local` created
  (empty template, gitignored) for server secrets.

### DB-layer tests (via tunnel psql on staging — all PASSED, test data cleaned up)
| Test | Result |
|---|---|
| Attempt limiter: 31st `record_submit_attempt` same IP-hash | **false** (31 rows recorded) ✔ |
| Valid `submit_inquiry` | lead created, id returned ✔ |
| Duplicate (same email+message <24h) | **same id returned**, no duplicate row ✔ |
| Honeypot filled | NULL, no row ✔ |
| Invalid email | `invalid_email` error ✔ |
| Rate limit: 6th distinct submit/10min | `rate_limited` error ✔ (5 succeeded) |
| Outbox trigger | 2 pending rows (webhook+email) created atomically per lead ✔ |
| EXECUTE privileges | anon=false, authenticated=false, service_role=true (catalog + REST 404) ✔ |
| Cleanup | test leads/attempts/rate rows deleted (notifications cascaded); counts back to 0 ✔ |

### BLOCKED — owner actions required (no credentials invented, nothing bypassed)
1. **Cloudflare Turnstile (staging):** create widget for the staging domain →
   site key into `.env.staging.local` (`VITE_TURNSTILE_SITE_KEY=`), secret into
   `.env.staging.edge.local` (`TURNSTILE_SECRET_KEY=`) **and** the staging Edge runtime env in Coolify.
2. **HMAC key:** generate a random ≥32-char `ATTEMPT_HASH_KEY` into `.env.staging.edge.local` + Coolify edge env.
3. **Resend (staging):** `RESEND_API_KEY`, `RESEND_FROM` (verified sender), `ADMIN_NOTIFICATION_EMAIL` into the same file + Coolify edge env.
4. **Deploy the function to staging** (CLI has no self-hosted URL target — verified):
   Supabase Studio → Edge Functions → create `submit-inquiry` and paste
   `supabase/functions/submit-inquiry/index.ts`, **or** copy that folder into the
   functions volume on the server and restart edge-runtime. Runtime env must contain
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (auto-injected by self-hosted runtime),
   `TURNSTILE_SECRET_KEY`, `ATTEMPT_HASH_KEY`, plus Resend vars above.
5. Then: E2E tests (TEST-PLAN §1.7–1.11: valid/missing/invalid/replayed token, Siteverify-down,
   oversized body, retry/outbox via processor-less immediate attempts) and only after
   frontend verification enable draft 004's commented `REVOKE INSERT ON leads` (separate approval).

Until deployed, staging Contact submissions will honestly fail with the generic error
(no silent loss, no fake success) — production unaffected (separate codebase path/env).

## Security verification summary
- Role checks are database-backed (no frontend boolean authority) ✔; non-admin cannot see admin API data ✔;
  service-role only in server contexts (Edge Function design; not in bundle) ✔;
  RPC/limiter EXECUTE denied to browser roles ✔ (catalog + REST proof);
  secrets only in gitignored local files ✔ (presence booleans checked, values never printed).
- Finding carried forward: 7 files still hardcode `supabase.co` asset/function URLs
  (Footer, Navbar, PageLoader fallbacks; GenerateSitemapRobots/SEOQuickActions/SEOTools/SitemapRobots admin links)
  — cleanup is Stage 7/9 scope; they are public URLs, not credentials.

## Staging readiness assessment
- **Stage 4: ready** (pending browser-level logout/expiry test in Stage 12 harness).
- **Stage 5 DB layer: ready & tested.** Edge/Turnstile/Resend integration: **blocked on owner secrets + function deployment (owner server/Coolify actions above)**.
- Production: untouched (re-verified 15 sections earlier this session). No promotion implied.
- **Update (deployment prep):** Edge deployment audit + guide at `docs/deployment/STAGE-5-EDGE-DEPLOYMENT-GUIDE.md` (function hardened pre-deploy; method pending owner Docker inspection; secrets outstanding). Function remains **not deployed** (REST probe 404).
- **Architecture v2 (owner change):** Cloudflare Turnstile **removed everywhere** (widget component deleted, Contact rewired without token, function verification removed, Dockerfile/env refs purged — builds verified turnstile=0). Bot protection now = attempt limiter + honeypot + validation + RPC dedup/rate-limit. n8n webhook is server-side via `N8N_WEBHOOK_URL` + `X-Webhook-Secret` (`N8N_WEBHOOK_SECRET` generated locally in gitignored edge files; URL is owner ACTION). See ARCHITECTURE v2 + updated deployment guide. No CAPTCHA provider introduced (future decision only).
