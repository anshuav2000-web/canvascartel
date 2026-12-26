# Stage 5 Edge Function Deployment Guide — `submit-inquiry` (STAGING ONLY)

**Executive status:** Function code prepared + hardened + transpiles clean.
**NOT deployed** (REST probe: `/functions/v1/submit-inquiry` → 404). Deployment
method for this self-hosted installation is **unresolved pending owner-run
read-only Docker inspection** (§4) — no guessed paths/names are used below.
Production untouched; no production access in this preparation.

## 1. Edge Function security audit (`supabase/functions/submit-inquiry/index.ts`)
Runtime: Deno (`serve` std 0.190.0), `@supabase/supabase-js@2.89.0` via esm.sh —
both compatible with self-hosted Edge Runtime. APIs used: `Deno.env.get`,
`crypto.subtle` (HMAC), `AbortSignal.timeout`, streaming `Request.body` reader,
`fetch` (Siteverify/Resend/webhook) — all standard Edge Runtime APIs ✔.

| Area | Finding |
|---|---|
| `verify_jwt=false` (config.toml) | **Intentional & safe only in combination**: visitors are anonymous, so JWT can't gate them. Security instead = DB attempt limiter (IP+email, HMAC) + honeypot + strict validation + RPC EXECUTE service-role-only + dedup/rate-limit in RPC. No browser path reaches privileged DB ops without passing all of these (RPCs deny anon/authenticated at grant level — proven). Webhook/Resend secrets never leave server env. **v2: Cloudflare Turnstile removed by owner decision — no CAPTCHA provider (revisit only on measured bot traffic, separate approval).** |
| Bot protection (no CAPTCHA) | Layered server-side only: atomic attempt limiter → streamed body cap → allowlist validation → honeypot silent-drop → RPC dedup + per-email rate limit. Residual risk accepted/documented in ARCHITECTURE v2. |
| CORS | Allowlist from `ALLOWED_ORIGINS` (default production origin — **must be set to staging origin(s) at deploy**). CORS is response-header shaping only, never treated as auth (non-browser clients bypass it; all protections are server-side regardless). Preflight OPTIONS handled. |
| Method/body | POST-only (405 else). Early `Content-Length` >32 KB → 413 **plus streaming byte cap** (hardening applied this prep — header can lie). |
| Validation | Allowlist extraction: non-string/oversize → null; email/phone/page_url patterns; source allowlist; unknown fields ignored; RPC re-validates authoritatively. Privileged fields (status/owner) are not accepted from the client at all. |
| Honeypot | After attempt limiter: filled → silent 200 drop, no row. |
| Duplicates | RPC advisory-locked dedup (24h same email+message → same id). **Hardening applied:** function now checks outbox `status='sent'` per channel and never re-notifies an already-sent channel (duplicate submissions must not re-fire webhook/email). |
| Rate limiting | Atomic DB limiter (008) runs *before* Siteverify (protects quota), HMAC identifiers, fail-closed 502 if key/RPC unavailable. Residual: IP trust depends on proxy headers (cf-connecting-ip preferred, last XFF fallback — staging verification in E2E #9). |
| RPC usage | Service-role client only; EXECUTE grants verified anon/authenticated=false. |
| Webhook | URL+secret from **Edge env** (`N8N_WEBHOOK_URL`/`N8N_WEBHOOK_SECRET`, never DB-public/browser), **https-only enforced**, `X-Webhook-Secret` header + `Idempotency-Key: <lead_id>:webhook`, payload = inquiry fields + lead id, 10s timeout, minimised `webhook_logs` entry (no PII/secrets). At-least-once: n8n workflow dedups on lead id. |
| Resend | Sender **required** from env (placeholder default removed — hardening; unconfigured → email channel skipped, outbox marked accordingly by processor later), `Idempotency-Key: <lead_id>:email`, escaped HTML, failure logs **status only** (no bodies/PII). Admin-only recipient (no lead confirmation email in this design — decision recorded; old per-lead confirmation behaviour intentionally not carried over). |
| Secrets to browser | None: responses contain only `{success,id,notified}` or generic error codes. No stack traces, no env values, no SQL text. |

## 2. Environment-variable checklist (every var referenced in code)
| Variable | Purpose | Req | Configure in `.env.staging.edge.local`? | Coolify Edge Runtime env? | Frontend build? | Restart/redeploy on change? |
|---|---|---|---|---|---|---|
| ~~`VITE_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY`~~ | **Removed — no Cloudflare Turnstile (owner decision)** | No | Removed from files | Removed (never set in Coolify) | Never | — |
| `N8N_WEBHOOK_URL` | n8n workflow endpoint (Edge→n8n) | Yes | Yes (empty — owner fills staging test URL) | **Yes** | Never | Edge runtime restart/redeploy |
| `N8N_WEBHOOK_SECRET` | `X-Webhook-Secret` shared secret | Yes | Yes (generated locally ✔) | **Yes — copy exact local value** | Never | Edge runtime restart/redeploy |
| `ATTEMPT_HASH_KEY` | HMAC limiter IDs | Yes (fail-closed 502 absent) | Yes | **Yes** | Never | Edge restart/redeploy |
| `RESEND_API_KEY` | Email send | Yes* | Yes | **Yes** | Never | Edge restart/redeploy |
| `RESEND_FROM` | Verified sender | Yes* | Yes | **Yes** | Never | Edge restart/redeploy |
| `ADMIN_NOTIFICATION_EMAIL` | Recipient | Yes* | Yes | **Yes** | Never | Edge restart/redeploy |
| `ALLOWED_ORIGINS` | CORS allowlist | Yes (staging origins) | Yes | **Yes** | No | Edge restart/redeploy |
| `SUPABASE_URL` | Runtime-provided | Yes | No | Auto-injected by self-hosted runtime (verify §4) | n/a | — |
| `SUPABASE_SERVICE_ROLE_KEY` | RPC/settings/log writes | Yes | **No — do not collect for inventory; runtime-injected only** | Auto-injected (verify §4) | **Never** | — |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` | Frontend client | Yes | In `.env.staging.local` ✔ present | No | Yes ✔ present | Frontend rebuild |

\* Resend trio: if entirely absent the function still persists inquiries and marks email `skipped` — but Stage-5 acceptance requires configured email, so treat as required for sign-off.
Exposure checks done: env files gitignored (`.env.*`) ✔; git diff secret-pattern count **0** ✔; function contains env *names* only ✔; no `VITE_` secret vars ✔.

## 3. Verified deployment method
**Method still UNRESOLVED pending §4 mount/Studio inspection** (deliberately not guessed). Verified so far via Coolify API (read-only):
- Staging stack = service `supabase-xv1kjh2tk6lxc3tqsdmwq8nd` (uuid `xv1kjh2tk6lxc3tqsdmwq8nd`, the sslip host); 109 platform env vars present incl. `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_PUBLIC_URL` (names verified, values never printed).
- **All custom Edge secrets MISSING from the staging service env:** `N8N_WEBHOOK_URL`, `N8N_WEBHOOK_SECRET`, `ATTEMPT_HASH_KEY`, `RESEND_API_KEY`, `RESEND_FROM`, `ADMIN_NOTIFICATION_EMAIL`, `ALLOWED_ORIGINS` — must be added (values from local `.env.staging.edge.local`; HMAC/secret values hash-compared at deploy time) before deploy.
- Decision tree once §4 outputs return:
  - **Method A — Studio UI:** if Studio exposes a working Edge Functions deploy for this runtime → use it (paste file, set env, redeploy).
  - **Method B — Functions-volume copy:** if edge-runtime mounts a host functions directory → backup, copy `submit-inquiry/`, restart **only** edge-runtime via Coolify.
CLI `functions deploy` is **not** usable here (verified: remote-only linked-project model, no URL target in v3.8.0). `db dump` via CLI also needs Docker (absent locally) — deployment inspection is owner-run on the server (§4).

## 4. Owner read-only inspection (run on server; paste outputs — names/paths/versions only, NO env values)
```bash
# [Coolify server shell] container inventory
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}' | grep -iE 'supabase|edge|studio|kong|auth'
# [identify EDGE container from above, then:]
docker inspect <EDGE_CONTAINER> --format '{{json .Mounts}}'
docker inspect <EDGE_CONTAINER> --format '{{range .Config.Env}}{{println .}}{{end}}' | cut -d= -f1 | sort
docker inspect <EDGE_CONTAINER> --format '{{.Config.Image}}'
# studio container mounts/env-names similarly; functions dir listing:
ls -la <FUNCTIONS_HOST_PATH from mounts above> 2>/dev/null
# inside edge container (ls only): docker exec <EDGE_CONTAINER> sh -c 'ls -la /home/deno/functions 2>/dev/null; ls -la /functions 2>/dev/null; env | cut -d= -f1 | sort'
ss -tlnp 2>/dev/null | grep -E ':(8000|8080|3000|5432)\b' || true   # routing/listener evidence only
```
Agent then fills §3/§5 placeholders from these outputs (no guessed paths).

## 5. Deployment commands (placeholders resolved ONLY from §4 outputs)
Labels: **[PC]** Windows PowerShell · **[SVR]** Coolify server shell · **[CTR]** container shell.
```bash
# [SVR] backup existing functions dir (if any)
cp -a <VERIFIED_FUNCTIONS_HOST_PATH> <VERIFIED_FUNCTIONS_HOST_PATH>.bak-$(date +%Y%m%d%H%M%S)
# [SVR] deploy (Method B template — fill after §4)
mkdir -p <VERIFIED_FUNCTIONS_HOST_PATH>/submit-inquiry
cp <uploaded index.ts> <VERIFIED_FUNCTIONS_HOST_PATH>/submit-inquiry/index.ts
# [SVR] restart ONLY edge runtime via Coolify UI (service restart) — no sshd/docker-global restarts
# [PC] availability probe (expect NOT 404; POST {} -> 400 invalid_request from validation, proving the function is live)
curl.exe -s -o NUL -w "%{http_code}\n" -X POST <STAGING_URL>/functions/v1/submit-inquiry -H "apikey: <ANON from .env.staging.local>" -H "Content-Type: application/json" -d "{}"
# [SVR] logs (redact if needed): docker logs --tail 50 <EDGE_CONTAINER>   (never copy env values from logs into chat)
```
Method A (Studio): create function `submit-inquiry`, paste file, deploy, set env vars on edge service in Coolify, restart edge service if UI requires.

## 6. E2E test plan (staging; designated test recipient only; no CAPTCHA by design)
Common setup: staging frontend build (`--mode staging`) served locally (`vite preview --mode staging --port 5173`) so the real widget executes; DB assertions via tunnel psql (read-only); cleanup deletes test leads by `@staging.canvascartel.local` email (cascades outbox) after each destructive case. Never use real customer addresses.
| # | Test | Input | Expect HTTP / behavior | DB effect | Notify | Cleanup/evidence |
|---|---|---|---|---|---|---|
| 1 | Invalid input | POST with array/object fields, bad email, oversize (>32 KB stream) | 400 / 413, no row | none (attempt row +1) | none | log status+code |
| 2 | Honeypot | valid payload + honeypot filled | 200 `{id:null}` silent drop | no lead | none | log |
| 3 | Duplicate | same valid payload twice (fresh requests) | 200 both, **same lead id** | exactly 1 lead | webhook/email **once only** (already-sent skip) | delete test lead |
| 4 | Rate limiting (email) | 6th distinct submit same email <10min | 429 `rate_limited` | 5 leads max | none for rejected | delete test leads |
| 5 | Valid inquiry | full valid payload via UI form (no CAPTCHA by design) | 200 `{success,id,notified}` | 1 lead `source=contact`; outbox rows sent-or-pending | n8n staging test workflow receives payload with lead id (dedups); Resend to designated staging inbox only | delete lead + asserts |
| 6 | Honeypot | valid token + honeypot filled (curl) | 200 `{id:null}` | no lead | none | log |
| 7 | Duplicate | valid fresh token, identical email+message | 200 same id | still 1 lead; **no second notifications** (outbox sent-skip) | none second time | delete lead |
| 8 | Email rate limit | >10 attempts same test email/10min (invalid tokens fine — limiter runs first) | 429 after threshold | attempts rows accumulate | none | purge attempts test rows |
| 9 | IP rate limit | >30 attempts same IP | 429; verify observed IP header matches test client (§1.9-style check via function log/response timing + attempts ip_hash present) | attempts rows | none | purge |
| 10 | Webhook failure | point staging `integration_settings.webhook_settings.webhookUrl` at owner's staging test endpoint returning 500 (owner sets via SQL/Studio — staging only) | 200 persisted; `notified.webhook=false`; outbox pending attempts=1 | lead exists | webhook_logs success=false row | restore test URL value; delete lead |
| 11 | Resend failure | temporarily invalid `RESEND_API_KEY` in staging edge env (owner) | 200 persisted; `notified.email=false`; outbox pending | lead exists | none (status-only log) | restore key; delete lead |
| 12 | CORS unauthorized origin | curl with `Origin: https://evil.example` + valid token | Browser would block read; function still validates token server-side (CORS ≠ auth proof: without token → 400 regardless of Origin) | per token validity | per validity | log |
| 13 | Direct anon RPC | POST `/rest/v1/rpc/submit_inquiry` apikey only | 404 (no EXECUTE) | 0 rows | none | log status |
| 14 | Direct authenticated RPC | sign in staging test user, POST rpc with user JWT | 404/403 (no EXECUTE) | 0 rows | none | log |
| 15 | Admin visibility | sign in staging admin (UI or REST) | leads list shows test inquiry with status new; outbox statuses visible in DB | — | — | delete test lead after evidence |

## 7. Rollback
- Function: restore `<FUNCTIONS_HOST_PATH>.bak-<ts>` (or previous Studio version), restart edge service only, re-probe 404/previous behaviour, check logs.
- Env: revert Coolify edge env values from password manager history (values never in git/chat); restart edge service.
- DB: no migration rollback implied (function deploy alone changes no schema). Full staging snapshot (`staging-before-snapshot.dump`) remains last-resort for staging only.
- Verify rollback: prior function responds as before; `inet_server_addr()` identity re-asserted; production re-checked (health + 15 sections) read-only.

## 8. Production-isolation evidence
All verification ran against the sslip staging host / tunnel (10.0.11.4); production
(`dsuvcvb….supabase.co`) only ever received anonymous GET section reads by prior
approved checks (15 sections unchanged after execution). Frontend staging build
contains staging host in JS config (pre-existing hardcoded cloud asset URLs in 7 files
are public asset links, tracked for Stage 7/9 — not credentials, not DB connections).

## 9. Unresolved blockers
1. **Owner inspection outputs (§4)** — container names/mounts/env-names, Studio deploy support, functions path, runtime image/version.
2. **Secrets:** `N8N_WEBHOOK_URL` (staging test workflow), `ATTEMPT_HASH_KEY` + `N8N_WEBHOOK_SECRET` (already generated in local edge file — copy exact values), Resend trio, `ALLOWED_ORIGINS` staging values (fill local edge file + Coolify edge env).
3. **Staging origin:** final staging frontend origin to allowlist (local preview vs deployed staging URL).
4. **n8n staging test workflow** with lead-id dedup for test #5/#10 (owner-side n8n config; do not point at production workflow).
5. Functions-runtime env auto-injection (`SUPABASE_URL`/`SERVICE_ROLE_KEY`) — confirm from §4 env-names output.

## 10. Explicit deployment approval checklist (all must be YES before deploying)
- [ ] §4 outputs reviewed; §5 placeholders filled with verified values only
- [ ] All §2 required secrets present in Coolify edge env (names verified, values never printed)
- [ ] Function backup command tested against the real directory
- [ ] Rollback (§7) rehearsed on paper against verified paths
- [ ] E2E test recipient designated (staging inbox only)
- [ ] Owner explicit approval: "Deploy submit-inquiry to STAGING"
