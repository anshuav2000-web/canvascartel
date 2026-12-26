# Stage 5 Inquiry Architecture — Option B v2 (Turnstile REMOVED, n8n server-side)

Owner decision: **no Cloudflare Turnstile** (removed everywhere — code, env, builds
verified 0 refs). Anti-spam remains layered server-side. The **only** public inquiry
entry point is the `submit-inquiry` Edge Function. Draft/deployable code:
`supabase/functions/submit-inquiry/index.ts` (synced copy in this folder).

## Flow
```
Browser form (honeypot field only — no CAPTCHA widget, no webhook URL)
  │  POST /functions/v1/submit-inquiry { honeypot, name, email, phone, company,
  │                                       service, budget, message, source, page_url }
  ▼
Edge Function (Deno)
  0. Body-size cap (32 KB streamed → 413); attempt recorded + sliding-window
     rate limit (per IP-hash >30/10min, per email-hash >10/10min → 429; fail-closed 502)
  1. CORS: allow configured site origins only (+ local dev origins in dev).
     **CORS is not authentication** — security comes from limiter + validation +
     honeypot + RPC privileges below.
  2. Field validation (types, lengths, email/phone patterns, http/https page_url,
     source allowlist; unknown fields ignored) — RPC re-validates authoritatively.
  3. Honeypot non-empty → 200 silent drop (no row, no oracle).
  4. RPC submit_inquiry(...) via service-role client (validation, dedup 24h,
     rate-limit 5/10min per email) → coded errors: invalid_* → 400, rate_limited → 429.
  5. Persisted (DB row id) ──► THEN notifications (never undo persistence):
     a. n8n webhook: POST to N8N_WEBHOOK_URL (server env only) with
        X-Webhook-Secret header + Idempotency-Key <lead_id>:webhook, payload = inquiry
        fields + lead id (receiver dedups on id), 10s timeout, https-only;
        outcome logged to webhook_logs (minimised, no PII/secrets) + outbox status.
     b. Resend email to admin (escaped HTML, Idempotency-Key <lead_id>:email),
        only if RESEND_API_KEY + RESEND_FROM + ADMIN_NOTIFICATION_EMAIL configure it.
     Notification failures never delete the inquiry; response reports
     notified:{webhook,email} booleans; outbox rows (trigger-created, +2min grace)
     are retried by the Stage-6 processor with backoff — retries never re-insert leads.
  6. 200 { success:true, id, notified:{webhook,email} }
```

## Bot-protection evaluation (no CAPTCHA provider introduced)
Retained layers: atomic IP/email attempt limiter (HMAC IDs) → strict server-side
validation (edge + RPC) → honeypot → RPC dedup (24h) + per-email rate limit → CORS allowlist.
Optional future CAPTCHA (hCaptcha / reCAPTCHA / Turnstile) requires separate owner
approval; revisit only if measured bot traffic warrants it. Residual risk accepted by owner.

## n8n workflow contract (owner configures in n8n)
- Webhook node: Authentication = **Header Auth**, header name `X-Webhook-Secret`,
  value = `N8N_WEBHOOK_SECRET` from the Edge env file (never in chat/git).
- Respond: immediately (200) after accepting; deduplicate downstream steps on lead `id`
  (our retries are at-least-once; duplicate deliveries must be no-ops in the workflow).
- Payload: `{id,name,email,phone,company,service,budget,message,source,page_url,submitted_at}`.

## Authorization (bypass requirement)
`submit_inquiry` EXECUTE: **service_role only**. Direct anon leads INSERT revoked only
at Stage-5 cutover after E2E (commented step in draft 004 — still pending approval).

## Secrets (server-side only)
| Secret | Location |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Auto-injected by Supabase runtime |
| `N8N_WEBHOOK_URL` | Edge env (local `.env.staging.edge.local` / `.env.production.edge.local` mirrors) |
| `N8N_WEBHOOK_SECRET` | Edge env (generated locally into gitignored files; copy identical value into n8n Header Auth + Coolify edge env) |
| `ATTEMPT_HASH_KEY` | Edge env (generated locally ✔) |
| `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_NOTIFICATION_EMAIL` | Edge env (owner to fill) |
| `ALLOWED_ORIGINS` | Edge env (staging set ✔ local; production = https://canvascartel.in at promotion) |
Frontend gets **no** webhook/Turnstile variables (only `VITE_SUPABASE_*`).

## Response contract
200 persisted `{success,id,notified}` · 200 honeypot `{success,id:null}` ·
400 invalid_json/invalid_request · 413 payload_too_large · 429 rate_limited ·
502 internal_error (limiter unavailable, fail-closed) · 500 internal_error (RPC unexpected).
Notification failures do not change the 200 (inquiry persisted) but are reported via `notified` + outbox/logs.

## Historical exposure note
Legacy production `site_content.webhook_settings` still contains the old n8n URL
(anon-readable, verified) until the Stage-7 strip at promotion; **no frontend code reads it
anymore** (browser webhook paths deleted: useWebhook.ts removed, Quiz env-fetch removed,
ngrok code default emptied). Rotate that URL at the promotion cutover window (Gate 4), never before consumers are server-side.
