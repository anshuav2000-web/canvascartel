# Staging Schema-Export & Migration Execution Plan (FOR APPROVAL — nothing executed yet)

Owners decisions recorded: staging = fresh Coolify Supabase (backup **not required**);
production backup **deferred** (does not block staging preparation; still required
before any production promotion); production remains **completely untouched**.

## Current verified state (refreshed — execution session prep)
- Staging instance: fresh/empty (verified by full read-only inventory via SSH tunnel:
  PG 17.11 @ container 10.0.11.4, public schema 0 tables/policies/functions,
  pg_net + supabase_vault installed, pg_cron available-not-installed,
  auth users 0, storage buckets 0, no `supabase_migrations` history).
  Report: `docs/database/STAGING-DATABASE-INVENTORY.md`.
- Staging env (`.env.staging.local`): URL + anon/publishable key present; git-ignored ✔.
- Staging DB credentials (`.env.staging.db.local`): tunnel variables present
  (SSH host/port/user=tunnelstg, container IP, DB password) — values never logged.
- Local tooling: PostgreSQL 16 client installed ✔ (`psql`/`pg_dump` 16.16 verified);
  Supabase CLI **not yet installed** (session Step 0b verifies/installs it — see
  `STAGING-EXECUTION-SESSION-PREP.md`). Docker not required for the chosen CLI path.
- Production: Supabase Cloud (restored `.env` from git HEAD, health 200, 15 sections);
  untouched. Production backup deferred (required only before prod promotion).

## Step 0 — Tooling (DONE for psql/pg_dump; CLI verification at session start)
PostgreSQL 16 client tools installed via winget ✔ (`psql --version`, `pg_dump --version` = 16.16).
Step 0b at execution session: install/verify Supabase CLI (`npx supabase --version`),
confirm `db push --db-url` behaviour + target-host echo BEFORE any push
(see STAGING-EXECUTION-SESSION-PREP.md §3 — never use a linked cloud project).

## Step 1 — Staging connectivity + capability inventory (read-only SELECTs, after approval)
Credentials sourced **only** from `.env.staging.db.local` (host/port/db/user/password).
Build `STAGING_DATABASE_URL=postgresql://<user>:<password>@<host>:<port>/<db>?sslmode=require`.
TCP/TLS connect test, then read-only catalog queries (no data modification):
```sql
select version();
select extname, extversion from pg_extension order by extname;
-- required later: pg_cron, pg_net, vault (supabase_vault), pgcrypto, uuid-ossp/pgcrypto for gen_random_uuid
select schemaname, tablename from pg_tables where schemaname in ('public','auth','storage') order by 1,2;
select * from pg_policies where schemaname='public';
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema='public' order by table_name, grantee, privilege_type;
select nspname from pg_namespace order by 1;
```
Record: reachable Y/N, Postgres version, extensions present/missing, existing public tables (expect none beyond Supabase defaults), policies/grants baseline. **Gate G1:** report shown to owner before any DDL.

## Step 2 — Schema export (staging baseline + production baseline reference)
Staging (fresh, after inventory):
```
pg_dump "$STAGING_DATABASE_URL" --schema-only --no-owner --no-privileges -f docs/../staging-schema-before.sql   (store outside repo or gitignored path)
```
Production: **deferred** with backup — when owner provides prod DB connection via a
separate local gitignored file at promotion time, same command with `PROD_DATABASE_URL`
(read-only credential ideally) → diff vs repo migrations (`supabase/migrations/*`) and
vs staging-after-migrations. Until then the known drift list (15 live sections incl.
3 code-unknown, numeric service IDs) stands as the production baseline note.
**Gate G2:** diff report (missing/extra tables, columns, policies, functions) approved before DDL.

## Step 3 — Migration execution on STAGING ONLY (sequence + per-file evidence)
Precondition: staging snapshot (`pg_dump` full, trivial on fresh DB) taken regardless.
Execute one file at a time; after each: capture psql output (ON_ERROR_STOP=1), run its
postchecks, record in tracker. Stop-on-first-error; never continue past a failed file.

| # | File | Prechecks | Command | Postchecks |
|---|---|---|---|---|
| 1 | `001_lead_status_enum.sql` | enum exists | `psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f 001...` (alone, own transaction) | `select enumlabel from pg_enum join pg_type ...` shows 7 values incl. legacy |
| 2 | `002_integrity_and_indexes.sql` | distinct `job_applications.status` values; duplicate job titles | same pattern | columns/indexes/policies present; constraints NOT VALID listed |
| 3 | `003_integration_settings.sql` | site_content may be empty on fresh staging (copies no-op — expected) | same | table exists; anon REST SELECT denied (tested via API, §5) |
| 4 | `004_submit_inquiry_rpc.sql` | 002 applied | same | function exists; EXECUTE grants = service_role only (catalog check) |
| 5 | `005_webhook_logs_policy.sql` | `webhook_logs` exists (002-era schema — note: fresh staging needs base tables first, see note) | same | anon INSERT policy gone |
| 6 | `006_audit_triggers.sql` | 002 columns exist | same | triggers listed; recursion smoke test (update a staging lead status, verify columns set once) |
| 7 | `008_edge_attempt_limiter.sql` | — | same | table+RPC grants service-only; concurrent test (Stage 5 tests) |
| 8 | `009_notification_outbox.sql` | leads table exists | same | trigger creates 2 rows on staging test lead insert (then clean test row) |

**Ordering caveat (fresh staging):** drafts 002–009 presuppose the base schema from
`supabase/migrations/*` (leads, site_content, webhook_logs, job_openings, storage policies…).
Fresh self-hosted staging has **none** of it. Step 3 must therefore be preceded by:
apply repo base migrations (13 files, in timestamp order) **or** a schema-only dump
restored from production baseline (deferred) — recommended: base migrations first
(they are the version-controlled expected schema), then drafts 001–009, then diff
against known production drift (extra `wa-*` sections are data, not schema;
`custom_package_builder` section unused by code). This decision is Gate G2 content.

Rollback per file: documented in `docs/migrations-staging/README.md`; staging snapshot
(dump before Step 3) is the universal rollback (restore into staging only).

## Step 4 — Post-migration verification (staging only, evidence reported)
- Catalog diff: staging-after vs staging-before vs repo-expected (tables/columns/indexes/policies/functions/triggers/grants).
- REST authorization matrix spot-checks with staging anon key (TEST-PLAN §3): integration_settings denied, submit_inquiry EXECUTE denied for anon, record_submit_attempt denied for anon, leads direct INSERT still allowed **until** frontend cutover (commented revoke stays off), link_previews (010, later stage) published-only.
- Extension-dependent features confirmed or flagged (pg_cron/pg_net/vault → Stage 6 design adjusts if absent).

## Step 5 — Handoff gate
Report: per-file outputs, diff summary, test results, remaining defects.
**Stop. Production untouched. No Edge Function deployment, no frontend changes**
until separate approvals per stage.
