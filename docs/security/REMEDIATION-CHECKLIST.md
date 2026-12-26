# Security Remediation Checklist (OWASP-mapped)

Status key: 🔴 open · 🟡 partially mitigated repo-side · ⏳ owner/external ·
✅ done. Nothing here is claimed fixed until staging tests pass (TEST-PLAN §3).

## Credential & secret management — OWASP A02/A07
- 🔴 **Coolify API token committed in 7 root scripts** (since initial commit).
  Repo-side deletion done; **owner: revoke + reissue in Coolify dashboard**, audit Coolify logs. History purge NOT recommended — rotation is the fix.
- 🔴 **n8n webhook URL publicly readable** via `site_content` anon SELECT (live-verified). Owner: rotate webhook path in n8n; code fix: move to `integration_settings`, browser never calls it.
- 🟡 `.env` was tracked (publishable/anon key only — history scan: **no service-role key ever committed**). Untracked + gitignored ✔; owner: confirm no other secrets in `.env` variants; Supabase anon key is public-by-design, RLS is the boundary.
- ⏳ **Resend**: domain verification unverified (SPF/DKIM/DMARC) — owner confirms; sender must be verified company domain. API key must exist only as Edge Function secret (verify in Stage 2 inventory).
- ⏳ `GOOGLE_SERVICE_ACCOUNT_JSON` secret presence unverified — Stage 2 inventory.
- 🔴 Edge Function secrets inventory unknown (which functions have which secrets deployed) — Stage 2.

## Broken access control — OWASP A01 (highest impact)
- 🔴 `useAuth.checkAdminRole` hardcodes `isAdmin=true`; `ProtectedRoute` ignores `requireAdmin`. Any self-registered user reaches admin UI. Real boundary is RLS only.
- 🔴 `user_roles` never populated → legitimate admin locked out of data (0-row writes with success toasts).
- 🔴 Public signup open (owner gate: disable **only after** admin verified + role row confirmed).
- 🔴 `leads`/`webhook_logs`/`job_applications` anon INSERT `true` — unauthenticated spam/storage abuse direct via PostgREST.
- 🔴 `site_content` public SELECT exposes secrets (see above).
- 🔴 `leads` DELETE: no policy (availability/integrity annoyance, not exposure).
- 🟡 `profiles` UPDATE lacks `WITH CHECK`.
- Target: AUTHORIZATION-MATRIX.md. Tests: anon/U/D matrix on staging (§3 of test plan).

## Insecure design / SSRF / injection — OWASP A03, A10, A04
- 🔴 `send-webhook`: unauthenticated SSRF proxy (arbitrary caller URL/method, server-side fetch). Fix: server-side URL, https-only, block private/link-local/metadata addresses, timeout, size cap.
- 🔴 Email edge functions: unauthenticated relay + **HTML injection** (raw interpolation of name/message/etc. into email HTML). Fix: internal-secret only, Zod validation, escapeHtml on every field, sender pinned server-side.
- 🟡 Frontend XSS surface is small: no `dangerouslySetInnerHTML` in app code except dead `MetaTags` (JSON-LD stringify — would be safe) and library `chart.tsx` (static themes). Admin-entered CMS content renders as React text (escaped by default) — keep it that way; audit new code.
- 🔴 No server-side validation anywhere (PostgREST CHECKs absent; edge fns cast `req.json()`). Fix: DB CHECKs + RPC validation + edge Zod.
- 🔴 XML sitemap generation does not escape IDs/URLs.

## Cryptographic / session — OWASP A02, A07
- 🟡 Password hashing is Supabase Auth's responsibility (server-side) — no app hashing to fix. Client min-length 6 → raise to 12; enforce server policy in dashboard/`[auth]` config (Stage 2 verify).
- 🟡 Sessions persist in `localStorage` (XSS-exfiltratable if an XSS ever lands). Mitigations: keep React-escaped rendering, add CSP (below), short session expiry in dashboard settings.
- ⏳ Dashboard Auth hardening to verify: email confirmation ON, leaked-password protection, captcha (Turnstile) on auth + inquiry RPC path, redirect URL allowlist exact-match, session timeout, rate limits on auth endpoints (Supabase built-in — confirm enabled).

## Security misconfiguration — OWASP A05
- 🔴 `nginx.conf` + `public/_headers`: **no security headers** (CSP, X-Frame-Options/frame-ancestors, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, HSTS). Proposal in `deployment/COOLIFY-PROPOSAL.md`.
- 🔴 CORS `Access-Control-Allow-Origin: *` on all edge functions → scope per function (public generators may stay broad; admin/internal fns get origin allowlist + auth).
- 🔴 `verify_jwt=false` on all 8 functions → target matrix in AUTHORIZATION-MATRIX.
- 🟡 `index.html` static cache: nginx sets immutable 1y on js/css patterns; ensure `index.html` itself is `no-cache` (proposal), `_headers` `/*.js` rule is dangerous for non-hashed files — Docker is the target host, Netlify files removed.
- 🟡 `.git` not in `.dockerignore` (build context bloat; builder stage only — final nginx image doesn't include it, but fix anyway).
- 🟡 Dual lockfiles (`package-lock.json` + `bun.lockb`) and deprecated `drei`; `--legacy-peer-deps` masks conflicts — resolve in Stage 8 dep audit (remove dead three stack).

## Vulnerable components — OWASP A06
- 🟡 Run `npm audit` in Stage 2 (not yet run); pin/upgrade per results; remove unused deps (`three`, `@react-three/fiber`, `drei` — only dead `ThreeDHero`); single lockfile.

## Logging & PII — OWASP A09
- 🔴 PII in `webhook_logs.payload` retained indefinitely; `console.*` logs emails in edge functions; webhook URL stored in clear. Fix: minimise payload (no email/phone in logs, or hashed), retention/purge job, redacted logging.
- 🔴 Fake-success logging everywhere (`useWebhook` returns success on HTTP error; Quiz logs-and-succeeds) — silent failure is a security/integrity issue for inquiries. Fix: structured errors + admin-visible failure states.

## Storage
- 🔴 `resumes`: anon INSERT arbitrary paths (size/mime OK) → path convention + admin DELETE + orphan cleanup.
- 🟡 Public buckets `portfolio`/`site-assets`: admin write requires role row (availability, not exposure).

## Owner-external checklist (before Stage 3)
1. Revoke/rotate Coolify token; audit Coolify + Supabase logs since initial commit.
2. Rotate n8n webhook URL; confirm n8n endpoint liveness after rotation.
3. Supabase dashboard: admin user exists; `user_roles` admin row exists; Auth settings (confirm email, redirect allowlist `/reset-password`+`/auth`, leaked-password, captcha, session expiry); backup taken.
4. Resend: domain verified? SPF/DKIM/DMARC records? Approved sender address?
5. Confirm staging project created; provide its URL/publishable key via local `.env` (never chat) for Stage 2.
