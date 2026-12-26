# Staging Migration Execution Session — Preparation (NOT executed)

Status: preparation only. **No SQL executed, no migrations run, no database
objects changed, production not contacted.** Awaiting explicit approval.

Inputs verified this session: `STAGING-DATABASE-INVENTORY.md` (fresh PG 17.11
staging @10.0.11.4, public empty, pg_net/supabase_vault present, pg_cron
available-not-installed), `STAGING-MIGRATION-READINESS-REVIEW.md` (21-file
line review; safe order), `STAGING-EXECUTION-PLAN.md` (current-state refreshed:
tooling installed ✔, staging DB credentials present locally ✔, inventory done ✔).

## 1. Migration-history resolution (psql vs Supabase CLI)

Verified staging fact: `supabase_migrations.schema_migrations` **does not exist**
(fresh self-hosted instance, CLI never ran against it).

| Approach | Consequences |
|---|---|
| **psql per file** (no CLI) | Works for DDL, but leaves **no migration history**. A later `supabase db push` would consider all 13 base + any copied drafts unapplied and replay them → non-idempotent files fail (`CREATE TYPE/TABLE` exists). Remedy requires manually creating/seeding `supabase_migrations.schema_migrations` — its exact shape (`version`, `statements[]`, `name` vary by CLI version) cannot be asserted without evidence, and seeding is DML writing fabricated history. **Rejected as primary path.** |
| **Supabase CLI `db push --db-url`** (recommended) | CLI creates/owns its history table and records each applied file atomically; future pushes see correct state. Auditable (CLI output + our ledger). Self-hosted support: `--db-url` connects directly to the given Postgres (tunnel endpoint here) without cloud linking. Constraints: CLI not yet installed locally (Step 0b); repo `supabase/config.toml` contains the **cloud** project_id — execution must use `--db-url` only, never `supabase link`/linked mode, and verify the CLI's target output (and post-file `inet_server_addr() = 10.0.11.4`) before/after every push. CLI version behaviour (`--db-url` support) is verified at Step 0b via `--help` **before** any push; if unavailable, STOP and fall back to a separate psql+seeding decision (own approval). |

**Recommended approach (safe + auditable):** CLI incremental push —
move exactly one migration file into `supabase/migrations/` per invocation →
`supabase db push --db-url "$STAGING_DATABASE_URL"` → verify → next file.
Base files start in `supabase/migrations/`; at session start they are moved to a
pending folder and moved back one at a time (reversible file moves, restored in
full at session end). Drafts are copied in under timestamped execution names
(`20261227HHMMSS_<draft-name>.sql`, sorting after the last base file
`20260204091526`). Draft 007 is **excluded** (commented; would otherwise be
recorded as applied). Draft 010 not in this sequence. No manual history seeding.

## 2. Pre-execution checklist (all must pass before file #1)
- [ ] **Target identity:** URL/credentials sourced only from `.env.staging.db.local`
      (127.0.0.1:15432 tunnel → container 10.0.11.4). Pre-push probe (read-only):
      `select inet_server_addr(), current_database();` must return `10.0.11.4/postgres`. Mismatch → STOP.
- [ ] **Production unreachable by construction:** no command references the cloud
      host/credentials; `git HEAD:.env` cloud values are never loaded in the session;
      CLI invoked only with `--db-url` (never linked cloud project). Host assertion
      scripted before every push (parsed host must be the tunnel endpoint).
- [ ] **Snapshot:** full `pg_dump` of staging taken to a local gitignored path;
      `pg_restore --list` succeeds on it (fresh DB snapshot is small; universal rollback).
- [ ] **Stop-on-first-error:** `ON_ERROR_STOP`/CLI exit codes checked after every
      invocation; any non-zero → STOP, no continuation, report.
- [ ] **One file per invocation:** incremental move-in + single push + verification
      before the next file exists in `supabase/migrations/`.
- [ ] **Post-file verification** per ledger below (catalog SELECTs + REST anon checks).
- [ ] **pg_cron remains uninstalled** — no step creates extensions (verified available 1.6.4; Stage 6 decision later).
- [ ] Tunnel process confirmed listening (loopback 15432) at session start and end.

## 3. Execution ledger (21 files — all PENDING, evidence to be filled at execution)

| # | Execution file | Expected changes | Verification (read-only) | Rollback |
|---|---|---|---|---|
| B1 | `20251229110340_88c0f9ff…sql` | enums, 4 core tables, RLS, 3 fns, triggers, core policies | public tables/policies catalog | Snapshot restore |
| B2 | `20251229112145_50a6a186…sql` | has_role guard version | function def contains cross-user guard | Snapshot |
| B3 | `20251229115937_6917b8b5…sql` | `portfolio` bucket + 4 storage policies | `storage.buckets` row; policies | Snapshot (watch: bucket insert privilege) |
| B4 | `20251229124019_ffed14b0…sql` | `site-assets` bucket + 4 policies | bucket row present | Snapshot |
| B5 | `20251229163043_9c2770a6…sql` | profiles SELECT policies final-form v1 | policy names present | Snapshot |
| B6 | `20251229163134_eb25a7b1…sql` | leads admin SELECT policy v1 | policy present | Snapshot |
| B7 | `20251230070559_263d43ab…sql` | hardened update_updated_at_column | fn config search_path='' | Snapshot |
| B8 | `20251230070703_8e5361ab…sql` | profiles/leads/user_roles policies final | pg_policies exact set | Snapshot |
| B9 | `20260102194138_e8c37b64…sql` | webhook_logs + 3 policies (incl. anon INSERT — removed by draft 005) | table + policies | Snapshot |
| B10 | `20260113083251_e98ba5f5…sql` | job_applications + `resumes` private bucket (5MB/mimes) + policies + trigger | bucket limits; policies | Snapshot |
| B11 | `20260114073443_dad79f6d…sql` | job_openings + 5 policies + trigger | table + policies | Snapshot |
| B12 | `20260204091207_ea872579…sql` | DELETE favicon object (no-op fresh) | objects count 0 (unchanged) | n/a |
| B13 | `20260204091526_1c61ff55…sql` | branding favicon UPDATE (no-op fresh) | site_content rows 0 | n/a — never re-run on prod later |
| D1 | `20261227000001_001_lead_status_enum.sql` | lead_status +pending/contacted/qualified/converted | pg_enum labels = 7 incl. legacy | Additive — leave |
| D2 | `20261227000002_002_integrity_and_indexes.sql` | leads +5 cols, 4 NOT VALID checks, 7 indexes, DELETE policy, jobs FK+backfill(no-op), role-insert fn | columns/constraints/indexes catalog; optional VALIDATE on empty | Drop listed objects / snapshot |
| D3 | `20261227000003_003_integration_settings.sql` | integration_settings locked table (0 rows fresh) | grants catalog; anon REST denied | Drop table |
| D4 | `20261227000004_004_submit_inquiry_rpc.sql` | inquiry_rate_limits + submit_inquiry (EXECUTE service_role only) | fn grants; anon RPC denied via REST | Drop fn+table |
| D5 | `20261227000005_005_webhook_logs_policy.sql` | anon INSERT policy dropped | policy absence; service insert works (later test) | Recreate policy (staging) |
| D6 | `20261227000006_006_audit_triggers.sql` | audit trigger fns + 2 triggers | pg_trigger list; smoke update on staging test lead | Drop triggers/fns |
| D7 | `20261227000007_008_edge_attempt_limiter.sql` | submit_attempts + record_submit_attempt (service-only) | grants catalog; concurrency test Stage 5 | Drop fn+table (fn undeployed — n/a yet) |
| D8 | `20261227000008_009_notification_outbox.sql` | inquiry_notifications + enqueue trigger (2-min grace) | test lead insert → 2 outbox rows; cascade cleanup | Drop trigger→fn→policies→table |

## 4. Uncertainties carried into the session (verify at Step 0b, before push #1)
1. Supabase CLI presence/version + `db push --db-url` support on this machine (`--help`).
2. CLI behaviour on self-hosted PG17 (history schema creation, per-file transactions — enum file already isolated ✔).
3. Storage bucket INSERT privilege as `postgres` (B3/B4/B10 watch items; stop-on-error).
4. `shared_preload_libraries` (pg_cron) — Stage 6 only; not needed for this sequence.
5. Whether CLI prints/asserts target host clearly enough — supplemented by our own
   pre/post `inet_server_addr()` assertions (never rely on CLI output alone).

## 5. Post-sequence verification (staging only)
Catalog diff (before/after/expected), §3 REST authorization spot-checks
(anon denied: integration_settings, submit_inquiry EXECUTE, record_submit_attempt;
leads direct INSERT still allowed until Stage-5 cutover — by design), pg_cron still
absent, production re-checked read-only (health 200, 15 sections — unchanged).

## 6. CLI procedure verification evidence (verified this prep session — no migrations applied)

- **CLI version:** `supabase` **3.8.0** (via `npx supabase@latest`). v3 interface:
  no `--db-url` flag exists; direct targets use **`--remote=<ref|branch|url>`**
  (URL form verified working — target printed as `{"kind":"db-url","host":"127.0.0.1","port":15432}`).
  `--dry-run` exists: "Print the migrations that would be applied, but don't actually apply them."
- **URL format (password masked):**
  `postgresql://postgres:<redacted>@127.0.0.1:15432/postgres` — password
  percent-escaped via `[uri]::EscapeDataString` when building; in session scripts
  the URL lives only in a shell variable and all captured output is redacted
  before display. TLS notice from CLI ("Connected to 127.0.0.1 without TLS") is
  expected/safe here: the plaintext leg is loopback-only inside the SSH tunnel.
- **Discovery + history:** CLI discovers `supabase/migrations/*.sql` in filename
  order and compares against `supabase_migrations.schema_migrations` on the target.
  **Dry-run empirics (this session):** temp one-file project → would push exactly
  `20251229110340…sql` (1 file, exit 0); real repo → would push all 13 base files
  in order (exit 0). Before/after dry-runs: history table still **ABSENT**,
  public tables still **0** — dry-run made **no** history/DDL changes. Real pushes
  will create the history schema/table via the CLI itself (no manual seeding).
- **One-per-invocation proof:** the temp-project dry-run listed exactly one file
  when exactly one file existed in its `migrations/` dir → incremental move-in +
  one `db push --remote=<url>` per file enforces the rule mechanically.
- **Cloud fallback impossible in this setup:** CLI invoked only with explicit
  `--remote=<url>`; no linked project on this machine (`supabase/.temp` absent),
  no `SUPABASE_ACCESS_TOKEN` in env, and every output identifies
  `kind:"db-url", host:"127.0.0.1"` (custom Postgres). The cloud `project_id` in
  `supabase/config.toml` is inert unless `--remote` (linked) is used — never used here.
- **Target identity:** pre/post dry-run read-only `inet_server_addr()` = `10.0.11.4/32`, port 5432 ✔.
- **Snapshot tooling finding:** PG16 `pg_dump` **cannot** dump PG17 (server version
  mismatch — hard abort, verified). CLI `db dump` on Windows requires Docker/Podman
  (absent — verified failure `DockerRunError`). Portable PG17 binaries (17.12)
  extracted to temp ✔ (`pg_dump --version` verified) — no system install (winget
  PG17 install was cancelled at UAC; not retried).
- **Snapshot CREATED & VALIDATED (2026-12-26):** target guard
  `inet_server_addr()=10.0.11.4`, db `postgres`, server PG 17.11 → passed.
  `pg_dump` (17.12, custom format) exit **0** →
  `C:\Users\Priyankur\AppData\Local\Temp\opencode\staging-before-snapshot.dump`
  (**422,074 bytes**, modified 2026-12-26 04:35:39; archive created 04:35:01, gzip).
  `pg_restore --list` exit **0**, **691 TOC entries** (699 output lines) ✔.
  Snapshot is a pre-migration rollback point for staging ONLY (fresh DB; restore
  would be into staging/scratch only, never production — not performed).
- **pg_cron:** untouched/uninstalled ✔ (no step above installs anything into the DB).

**Stopped. No SQL executed in preparation. Awaiting explicit approval of this
session plan (including CLI incremental approach + Step 0b verification).**
