# Final Static Review — Drafts 008, 009 & submit-inquiry Edge Function

Scope: your seven verification points. Static review only — nothing executed,
deployed, or moved into deployable directories. Findings marked FIXED were
revised in the drafts during this pass; limitations are stated honestly.

## 1. Trusted-proxy client IP & spoofed forwarding headers — FIXED (residual risk remains)
- **Was:** first `x-forwarded-for` entry — client-controlled, trivially spoofed
  (attacker rotates fake first entries to evade per-IP limits entirely).
- **Now:** prefer `cf-connecting-ip` (set by Cloudflare's edge in front of
  Supabase; a client arriving *through* Cloudflare cannot forge it), else the
  **last** `x-forwarded-for` entry (appended by the nearest trusted proxy),
  validated against a conservative IP charset, else `null` (IP limiter skipped;
  email limiter + Turnstile still apply).
- **Residual:** if any deployment path reaches the function *without* a trusted
  proxy appending/overwriting these headers, values are attacker-influenced.
  Staging gate (§1.9): log observed `cf-connecting-ip`/XFF chain for a known test
  client and confirm it matches the expected public IP before trusting limits.
  Defense-in-depth means a spoofed IP only weakens one of four layers.

## 2. Concurrent rate limiting, hashing, retention — FIXED
- **Race was:** insert-then-count across separate PostgREST statements —
  N concurrent requests could all pass under threshold before their inserts
  became visible to each other's counts.
- **Now:** single RPC `record_submit_attempt` (008) taking advisory locks in a
  fixed ip→email order (deadlock-free), inserting and counting atomically in one
  transaction. Same-identifier concurrency serializes; different identifiers
  proceed in parallel.
- **Hashing was:** unsalted SHA-256 — IPv4 space and email dictionaries make
  reversal practical. **Now:** HMAC-SHA256 keyed by `ATTEMPT_HASH_KEY` (Edge
  secret; missing key fails closed 502). Key rotation invalidates prior hashes —
  acceptable: limiter windows are 10 minutes.
- **Cleanup:** 24h retention with a documented daily `pg_cron` purge (commented
  in 008; enable after verifying `pg_cron` on staging). Until then, manual purge
  during staging tests. `created_at` index supports the purge.
- **Residual:** in-flight overshoot is bounded to lock-waiters' ordering — counts
  are exact at lock acquisition; slow clients holding the transaction open delay
  same-identifier requests slightly (bounded by PostgREST statement timeouts).

## 3. Outbox transaction consistency (immediate attempt vs background retry) — FIXED
- Lead insert + outbox enqueue are atomic (trigger in the inserting transaction) ✔.
- **Was:** `next_retry_at DEFAULT now()` — the processor could claim a row while
  `submit-inquiry` was still making its immediate attempt (double delivery race).
  **Now:** trigger sets `next_retry_at = now() + 2 minutes` grace; the function's
  immediate-attempt bookkeeping only applies while `attempts = 0` (no-op if the
  processor already claimed the row, so attempt counts can't be clobbered).
- Crash windows: after lead commit, before immediate attempt → row due after
  grace → processor delivers ✔. After send, before status update → see §4.

## 4. External delivery idempotency & crash-after-send — AT-LEAST-ONCE (honest)
Exactly-once delivery to an external service is **not claimed and not achievable**
from this side alone.
- Crash after Resend accepts an email but before we record `sent`: retry sends
  again **with the same `Idempotency-Key: <lead_id>:email`** (now added in the
  draft). Resend deduplicates on that key within its window — duplicate email
  prevented *if* Resend honours it and the retry lands inside the window;
  outside it, a duplicate is possible.
- Webhook (n8n): **n8n provides no idempotency guarantee by itself.** Payloads and
  headers carry the lead `id` + `Idempotency-Key: <lead_id>:webhook`; the n8n
  workflow MUST deduplicate on lead id to be safe against retries (Stage 6
  configuration task + §1.10 test asserts our side effects, receiver dedup is
  verified with the workflow owner).
- What *is* guaranteed: lead rows are never duplicated (retries touch only the
  outbox row; `UNIQUE(lead_id, channel)`), and every delivery attempt is recorded.

## 5. RLS, grants, admin-only access (008/009) — FIXED
- `submit_attempts`: RLS on, no policies, REVOKE from PUBLIC/anon/authenticated,
  service_role only; `record_submit_attempt` EXECUTE service_role only ✔.
- `inquiry_notifications`: anon revoked; `authenticated` has SELECT/UPDATE grants
  but RLS `has_role(admin)` policies (SELECT **and** UPDATE — UPDATE was missing,
  now added for manual retry) reduce non-admins to zero rows ✔; service_role all ✔.
- Enqueue trigger: SECURITY DEFINER, `search_path=''`, fully qualified ✔.
- Staging verification (§3 matrix) must still confirm effective grants after
  application (project default-privilege differences are the usual surprise).

## 6. Retry processor auth / concurrency / backoff / dead-letter — SPECIFIED
See ARCHITECTURE.md §3b: internal-secret header (constant-time compare, 401 on
mismatch), `FOR UPDATE SKIP LOCKED` claiming, backoff 1m/5m/30m/2h/12h, dead
letter at 6 attempts (`failed`), admin manual retry via the new UPDATE policy.
**Not yet implemented** — Stage 6 builds it; §1.10 tests cover claim-once,
backoff progression, dead-letter, and manual recovery. Secrets for pg_net must
come from Vault/env, never literals in SQL.

## 7. Dependencies, rollback, staging-only order — DOCUMENTED
Order: 001 (alone) → 002 → 003 → 004 → 005 → 006 → 008 → 009, then (Stage 5)
deploy `submit-inquiry` to staging; 007 stays commented/optional.
Dependencies: 004 needs 002 columns; 006 needs 002 columns; 009 needs `leads`,
`has_role`, `update_updated_at_column` (migration 1); 008 independent.
Rollback: 009 = drop trigger → function → policies → table (outbox history only;
leads unaffected). 008 = **undeploy the Edge Function first** (it fails closed
without the RPC), then drop function/table (limiter state resets — acceptable).
All other rollbacks per migrations-staging/README.md.

## Remaining limitations (accepted, tracked)
1. At-least-once external delivery (§4) — receiver-side dedup required.
2. IP trust depends on proxy behaviour — staging header verification gate (§1.9).
3. pg_cron/pg_net/`vault` availability on the staging project unverified until Stage 2.
4. HMAC key rotation resets limiter windows (10-minute impact, benign).
5. Processor function itself is specified, not yet built (Stage 6).
