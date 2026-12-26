# Staging Migration Execution Ledger — COMPLETED (21/21)

Target asserted before/after every file: `inet_server_addr()=10.0.11.4`, db `postgres`, PG 17.11 via SSH tunnel 127.0.0.1:15432.
Method: Supabase CLI **3.8.0**, cumulative temp project (all previously-applied files + exactly one new file),
`db push --dry-run` gate (exactly 1 pending) → `db push --yes --remote=<staging-url>` (drafts also `--include-all`, see D1 note).
Snapshot before execution: `staging-before-snapshot.dump` (422,074 bytes; SHA-256-verified copy in `D:\CC updated website\staging-backups\`).
Per-file logs: temp `exec-logs\<SEQ>-dryrun.log` / `<SEQ>-push.log` (password-redacted).

| Seq | File | Dry-run | Push exit | Verification evidence | Status |
|---|---|---|---|---|---|
| B1 | 20251229110340_88c0f9ff… | 1 | 0 | 4 public tables, 10 public policies | DONE |
| B2 | 20251229112145_50a6a186… | 1 | 0 | has_role guard present (count=1) | DONE |
| B3 | 20251229115937_6917b8b5… | 1 | 0 | portfolio public=true; 4 policies (ilike recount) | DONE |
| B4 | 20251229124019_ffed14b0… | 1 | 0 | site-assets public=true; 4 policies | DONE |
| B5 | 20251229163043_9c2770a6… | 1 | 0 | 3 profiles policies | DONE |
| B6 | 20251229163134_eb25a7b1… | 1 | 0 | 3 leads policies | DONE |
| B7 | 20251230070559_263d43ab… | 1 | 0 | secdef=false, search_path="" | DONE |
| B8 | 20251230070703_8e5361ab… | 1 | 0 | 2 user_roles / 3 profiles / 3 leads policies | DONE |
| B9 | 20260102194138_e8c37b64… | 1 | 0 | webhook_logs table, 3 policies | DONE |
| B10 | 20260113083251_e98ba5f5… | 1 | 0 | job_applications; resumes public=false limit=5242880; 2 policies | DONE |
| B11 | 20260114073443_dad79f6d… | 1 | 0 | job_openings table, 5 policies | DONE |
| B12 | 20260204091207_ea872579… | 1 | — (see repair) | **REPAIRED** (below) | DONE via repair |
| B13 | 20260204091526_1c61ff55… | 1 | 0 | site_content rows=0 (no-op on fresh, as expected) | DONE |
| D1 | 001_lead_status_enum.sql | 1 (with --include-all) | 0 | enum = new,in_progress,closed,pending,contacted,qualified,converted | DONE |
| D2 | 002_integrity_and_indexes.sql | 1 | 0 | leads columns +source,page_url,status_changed_at,status_changed_by,deleted_at | DONE |
| D3 | 003_integration_settings.sql | 1 | 0 | table present, RLS on, 0 rows (fresh) | DONE |
| D4 | 004_submit_inquiry_rpc.sql | 1 | 0 | EXECUTE anon=false, authenticated=false, service_role=true | DONE |
| D5 | 005_webhook_logs_policy.sql | 1 | 0 | anon-insert policy gone (0), 2 policies remain | DONE |
| D6 | 006_audit_triggers.sql | 1 | 0 | 2 audit triggers present | DONE |
| D7 | 008_edge_attempt_limiter.sql | 1 | 0 | EXECUTE anon=false svc=true; submit_attempts present | DONE |
| D8 | 009_notification_outbox.sql | 1 | 0 | inquiry_notifications present; 1 enqueue trigger | DONE |

## B12 failure & approved repair (Option A, executed after explicit approval)
- Failure: `42501 Direct deletion from storage tables is not allowed` (self-hosted
  `protect_objects_delete` trigger). Rolled back fully (history ended B11, 0 objects).
- Repair executed 2026-12-26 with CLI pinned `supabase@3.8.0`:
  `migration repair --status applied --remote=<staging-url> --yes 20260204091207` → exit 0,
  "Repaired migration history: [20260204091207] => applied"; identity asserted before/after
  (10.0.11.4); history 12 versions; objects 0; public tables 7 (unchanged). SQL file itself not modified.

## Deviations / script corrections during execution (no SQL files modified)
1. Dry-run bullet detection (PowerShell encoding of `•`) — fixed to count `.sql` entries pre-JSON; gate re-verified.
2. Read-only PGOPTIONS leaking into first B1 push (25006 before any statement; verified zero application) — script fixed to clear it after identity checks.
3. CLI cumulative-project requirement (`DbPushMissingLocalError`) — temp projects include all previously-applied files + exactly one new file (dry-run still lists exactly 1).
4. Drafts D1–D8 required CLI `--include-all` (short versions `001`… sort before applied timestamps; CLI-suggested mechanism). Filenames/SQL unchanged; dry-run gate with the flag still listed exactly 1 migration per file.
5. B3 initial verification query used case-sensitive LIKE (showed 1); recount with ILIKE = 4 policies ✔ (query artifact corrected, migration unaffected).

## Final audit (read-only, after D8)
History **21 versions** · public tables **11** (profiles, user_roles, leads, site_content, webhook_logs,
job_applications, job_openings, integration_settings, inquiry_rate_limits, submit_attempts, inquiry_notifications) ·
RLS enabled on **all** public tables (none missing) · **24** public policies · 8 public functions ·
EXECUTE: submit_inquiry anon=false/svc=true, record_submit_attempt anon=false/svc=true ·
anon table SELECT denied: integration_settings/inquiry_notifications/submit_attempts (false) ·
leads anon INSERT still true (**by design pre-cutover**, commented revoke in 004 — Stage 5) ·
buckets: portfolio+site-assets public, resumes private ✔ · extensions unchanged (**pg_cron still absent**) ·
REST anon: integration_settings 401, inquiry_notifications 401, rpc submit_inquiry 404 (denied, 0 rows created) ✔ ·
production re-check: health/sections **15 unchanged** ✔ — production untouched.

**Sequence complete. Production promotion requires separate explicit approval (and production backup).**
