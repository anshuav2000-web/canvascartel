# Stage 5 Inquiry Architecture — Option B (approved)

The **only** public inquiry submission entry point is the `submit-inquiry`
Supabase Edge Function. Browsers never insert into `leads` directly and never
execute the privileged RPC. Draft function code: `submit-inquiry/index.ts`
(in this folder — **not** under `supabase/functions/`, not deployed).

## Flow

```
Browser form (+ Turnstile widget token, + honeypot field)
  │  POST /functions/v1/submit-inquiry  { token, honeypot, name, email, phone,
  │                                       company, service, budget, message, source, page_url }
  ▼
Edge Function (Deno)
  0. Body-size cap (32 KB → 413); attempt recorded + sliding-window rate limit
     (per IP-hash >30/10min, per email-hash >10/10min → 429; fails closed 502)
  1. CORS: allow configured site origins only (+ local dev origins in dev).
     **CORS is not authentication** — it only controls browser read access;
     the endpoint's security comes from Turnstile + validation + rate limits.
  2. Missing token            → 400 { success:false, error:{ code:'turnstile_missing' } }
  3. Siteverify (server-side) → invalid/expired/replayed → 403 turnstile_failed
  4. Honeypot non-empty       → 200 silent drop (no row; bots get no oracle)
  5. RPC submit_inquiry(...) via service-role client
     (validation, length caps, dedup 24h, rate-limit 5/10min per email)
     → coded errors mapped: invalid_* → 400, rate_limited → 429
  6. Persisted (DB row id) ──► THEN best-effort notifications:
     a. Webhook from integration_settings (server-side URL), timeout-capped,
        result logged to webhook_logs (minimised payload, no email/phone)
     b. Resend email to admin (+ confirmation to lead) with escaped HTML,
        only if RESEND_API_KEY + admin address configured
     Notification failures never delete/undo the inquiry; they are reported in
     the response as notified:{webhook,email} booleans and logged.
  7. 200 { success:true, id, notified:{ webhook, email } }
```

## Turnstile specifics

- Frontend: `VITE_TURNSTILE_SITE_KEY` (public site key) + widget script
  `https://challenges.cloudflare.com/turnstile/v0/api.js`. Render explicitly,
  obtain a **fresh token per submit attempt**, reset the widget after every
  attempt (success or failure) — tokens are single-use and expire (~5 min),
  so replayed/expired tokens fail Siteverify and are rejected (`403`).
- Server: `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`
  with `secret=TURNSTILE_SECRET_KEY` (Edge secret only), `response=token`,
  optional `remoteip` from `x-forwarded-for`. 10s timeout; network failure of
  Siteverify itself → fail closed (`502 turnstile_unavailable`), never accept.
- Test keys (verify against current Cloudflare docs at implementation):
  always-pass sitekey `1x00000000000000000000AA` / secret
  `1x0000000000000000000000000000000`; always-fail counterparts exist (`2x…`).

## Authorization (the bypass requirement)

- `submit_inquiry` EXECUTE granted to **service_role only** (draft 004 revised);
  revoked from PUBLIC/anon/authenticated ⇒ direct browser RPC calls get
  permission-denied on staging (TEST-PLAN asserts this).
- Direct `leads` table INSERT for anon/authenticated is revoked at cutover
  (commented step in 004, enabled only after staging verification).
- The Edge Function itself is public (`verify_jwt=false` is required — callers
  are anonymous visitors) but **accepts nothing without a valid Turnstile
  token**, and its privileged operations use only server-held secrets.

## Secrets (server-side only)

| Secret | Location | Used for |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase auto-provided Edge env | RPC call, settings reads, webhook_logs |
| `TURNSTILE_SECRET_KEY` | Edge secret (`supabase secrets set`) | Siteverify |
| `RESEND_API_KEY` | Edge secret | notification emails |
| `ADMIN_NOTIFICATION_EMAIL` | Edge secret / `integration_settings` | admin recipient (not in public `site_content`) |
| `INTERNAL_FUNCTION_SECRET` | Edge secret | only if email/webhook split into separate internal functions (Stage 6) |
| `VITE_TURNSTILE_SITE_KEY` | frontend build env (public) | widget rendering only |

## Response contract

| Case | HTTP | Body |
|---|---|---|
| Persisted | 200 | `{success:true, id, notified:{webhook:boolean,email:boolean}}` |
| Honeypot drop | 200 | `{success:true, id:null}` (indistinguishable UX) |
| Missing token | 400 | `{success:false, error:{code:'turnstile_missing', message}}` |
| Invalid/expired/replayed token | 403 | `{success:false, error:{code:'turnstile_failed', …}}` (Cloudflare error-codes logged server-side, not echoed beyond code) |
| Validation (RPC `invalid_*`) | 400 | `{success:false, error:{code:'invalid_*'}}` |
| Rate limited (RPC) | 429 | `{success:false, error:{code:'rate_limited'}}` |
| Siteverify unreachable | 502 | `{success:false, error:{code:'turnstile_unavailable'}}` |
| RPC unexpected failure | 500 | `{success:false, error:{code:'internal_error'}}` (detail logged, not echoed) |

Webhook/email failures do **not** change the 200 (inquiry already persisted);
they are visible via `notified` flags + `webhook_logs` + function logs, satisfying
"failed notifications must not cause an inquiry to disappear" without fake success.

## Acceptance checks (owner-added) — approach + tests

### 1. CORS ≠ authentication; validate every field server-side
Approach: Origin checks only shape CORS response headers. The function
independently (a) caps body size (`Content-Length` > 32 KB → 413) before parsing,
(b) requires a token of sane length (10–4096) and verifies it via Siteverify,
(c) extracts fields through a type+length allowlist (`str()` returns null for
non-strings/oversize; unknown fields ignored), (d) applies pattern checks
(email regex, phone charset/length, `page_url` must parse as http/https URL,
source allowlist), then (e) the RPC re-validates authoritatively (defense in depth).
Tests (TEST-PLAN §1.8): no-Origin curl without token → 400 (endpoint not
"protected" by CORS absence, just unusable from browsers); forged Origin +
bad token → 403; oversized body → 413; array/object-typed fields → 400;
unknown extra fields → ignored, still succeeds; malformed `page_url` → 400.

### 2. Edge-Function abuse protection / rate limiting
Layers, cheapest first: body cap → attempt limiter (draft 008
`submit_attempts`: every POST recorded with SHA-256 ip/email hashes only;
>30/IP/10min or >10/email/10min → 429; limiter failure → 502 fail-closed;
runs **before** Siteverify to protect quota) → Turnstile Siteverify →
RPC limiter (5 successful/email/10min) + dedup. Optional outer layer:
Cloudflare WAF rate-limit rule on the site domain (owner/Cloudflare side).
Known caveat: client IP comes from `x-forwarded-for` — **must be verified on
staging** that the platform populates it truthfully (TEST-PLAN §1.9 logs the
observed value); hashes (not raw IPs) are stored, 24h purge noted in 008.
Tests: 31 rapid attempts from one staging IP → 429 at threshold; per-email
threshold likewise; distinct-IP legitimate user unaffected; limiter table
unavailable (staging: revoke service grant) → 502, no row, no Siteverify spend.

### 3. Notification retry without duplicate leads (outbox)
Approach (draft 009): a trigger on `leads` inserts one pending outbox row per
channel (`UNIQUE(lead_id, channel)`) **in the same transaction as the inquiry** —
even a crash after the RPC cannot lose the retry obligation. `submit-inquiry`
makes one immediate attempt and records its outcome (`sent` / `pending` with
`attempts=1, next_retry_at=+1m` / `skipped` when unconfigured). A processor
(Stage 6: pg_cron every minute → pg_net → internal-secret Edge Function)
claims due rows `FOR UPDATE SKIP LOCKED`, delivers, and backs off
1m → 5m → 30m → 2h → 12h, max 6 attempts → `failed` (dead letter, admin-visible,
manual retry in Stage 7). **Retries only update the outbox row — leads are never
re-inserted**, so duplicates are structurally impossible; webhook payloads carry
the lead `id` for receiver-side dedup and Resend calls carry
`Idempotency-Key: <lead_id>:<channel>`.
Tests (§1.10): staging webhook returns 500 → lead persisted once, outbox
`pending attempts=1`; flip endpoint to 200 → processor marks `sent`, lead count
still 1, exactly one successful delivery; force 6 failures → `failed` visible in
admin; manual retry → `sent`; concurrent processor claims → no double-send
(SKIP LOCKED + unique row).

### 3b. Retry processor specification (Stage 6 implementation)
- **Trigger:** pg_cron every minute (verify `pg_cron` + `pg_net` extensions on
  staging first) → `pg_net.http_post` to the processor Edge Function carrying
  header `x-internal-secret` (value from Supabase Vault, never hardcoded in SQL).
- **Processor authentication:** the processor function requires that header,
  compared in constant time against `INTERNAL_FUNCTION_SECRET` env; mismatch →
  401. It is never callable from browsers (no CORS grant needed; direct calls
  without the secret fail).
- **Claim (concurrency-safe):** rows are claimed with
  `UPDATE … SET attempts = attempts + 1 WHERE id IN (SELECT id FROM
  inquiry_notifications WHERE status='pending' AND next_retry_at <= now()
  ORDER BY next_retry_at LIMIT 10 FOR UPDATE SKIP LOCKED) RETURNING *` —
  concurrent processors can never claim the same row.
- **Delivery:** webhook → `integration_settings` URL with
  `Idempotency-Key: <lead_id>:webhook`; email → Resend with
  `Idempotency-Key: <lead_id>:email`. Unconfigured channel → `skipped`
  (never loops forever).
- **Backoff / dead letter:** delays 1m, 5m, 30m, 2h, 12h by attempt count;
  `attempts >= 6` → `failed`. Failed rows are admin-visible (Stage 7 list);
  manual retry = admin UPDATE (`status='pending', attempts=0,
  next_retry_at=now()`) under the 009 admin UPDATE policy.
- **Honesty:** delivery is **at-least-once**, not exactly-once. See
  FINAL-REVIEW-008-009.md §4 for the crash-after-send analysis.

### 4. Secret-consumer trace before legacy config removal
Full trace in `SECRET-CONSUMERS.md` (13 consumers: browser hooks, Contact,
Quiz, LeadForm, Career, both admin settings pages, both notification functions,
`send-webhook`, code defaults). Gate: the commented key-strip in draft 003 runs
**only after** staging shows every consumer server-side — verified by
§1.11 tests (anon read of stripped sections shows no secret keys; browser
network capture shows no direct n8n fetches; frontend bundle grep has no
n8n/ngrok hosts; all four form sources still deliver end-to-end).

## Deployment notes for Stage 5 (after prerequisites)

1. Apply drafts 001–006 to staging; deploy this function to staging only:
   `supabase functions deploy submit-inquiry` (project = staging).
2. Set staging secrets: `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY` (if testing email).
3. Point staging frontend build at staging (`VITE_SUPABASE_URL` staging +
   `VITE_TURNSTILE_SITE_KEY` staging test key).
4. Run TEST-PLAN §1 + §3 (incl. direct-RPC-denied assertions).
5. Only then enable the commented `REVOKE INSERT ON leads` cutover step on staging.
