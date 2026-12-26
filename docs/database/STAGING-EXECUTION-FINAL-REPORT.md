# Staging Migration Execution — Final Report

**Result: 21/21 migrations applied and verified on STAGING only. Production untouched.**
Target asserted before/after every file (`inet_server_addr()=10.0.11.4`, PG 17.11, db `postgres`, via SSH tunnel 127.0.0.1:15432).
Full per-file evidence: `STAGING-MIGRATION-LEDGER.md`. Pre-run snapshot (SHA-256-verified copy):
`D:\CC updated website\staging-backups\staging-before-snapshot-20261226.dump` (422,074 bytes, `pg_restore --list` OK).

## Execution summary
- Phase A (13 base): B1–B11 applied cleanly one-per-invocation (checksums, 1-file dry-runs, identity asserts, history + object verification per file).
- B12 failed on self-hosted storage delete-protection (`42501`); fully rolled back; recovered via owner-approved
  `migration repair --status applied` (history-only, verified end-state already true) — SQL file unmodified.
- B13 applied (no-op on fresh DB, as expected).
- Phase B drafts 001–006, 008, 009 applied (001 enum with all 6 approved statuses + legacy retained;
  002 integrity/indexes/FK; 003 integration_settings; 004 service-role-only RPC; 005 webhook-log policy removed;
  006 audit triggers; 008 atomic attempt limiter; 009 notification outbox). Draft 007 excluded as instructed.
- Tooling deviations handled without SQL changes: script fixes for dry-run parsing + PGOPTIONS leak (both pre-push, zero DB effect),
  CLI cumulative-project requirement, and CLI `--include-all` for short draft versions (dry-run gate still exactly-1 per file).

## Final security audit (read-only catalog + REST anon checks)
- History: **21 versions** exactly as expected. Public tables: **11**, RLS enabled on **all**.
- Public policies: **24**. Public functions: 8 (incl. hardened has_role, submit_inquiry, record_submit_attempt, enqueue trigger fn).
- Privileges: `submit_inquiry` + `record_submit_attempt` EXECUTE — anon **false**, authenticated **false** (004 tested), service_role **true**.
- Anon table access: integration_settings/inquiry_notifications/submit_attempts SELECT **denied** (privilege false; REST 401).
  REST anon RPC `submit_inquiry` → **404** (not found for anon role), created **0 rows** ✔.
- Residual by design: anon INSERT on `leads` still granted until Stage-5 frontend cutover enables the commented revoke in draft 004.
- Buckets: portfolio + site-assets public, resumes private with 5 MB + mime limits ✔. Extensions unchanged — **pg_cron still absent** ✔.
- Production re-verified read-only afterwards: 15 site_content sections, unchanged ✔.

## Remaining risks / next gates
1. Stage 5 (Option B): deploy `submit-inquiry` Edge Function to staging only (secrets: TURNSTILE_SECRET_KEY, ATTEMPT_HASH_KEY,
   RESEND_*, service-role) + Turnstile widget in shared form; only then enable the commented leads-INSERT revoke on staging.
2. Stage 6 processor: pg_cron absent — use external scheduler (recommended) or install extension (needs preload check + approval).
3. Production promotion: requires production backup/restore verification + separate explicit approval; B12 file must NOT be re-run on prod (already in cloud history) and B13's cloud-URL UPDATE is historical there.
4. Draft 010 (Link Previews) not in this sequence — Stage 8.

**Status: staging database built and verified. Production untouched. Stopped for next-stage approval.**
