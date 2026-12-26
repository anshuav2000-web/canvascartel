# Staging Migration Execution-Readiness Review (static — no SQL executed)

Scope: 13 base migrations (`supabase/migrations/`) + drafts `001–006, 008, 009`
(`docs/migrations-staging/`), reviewed line-by-line against the verified fresh
staging inventory (`STAGING-DATABASE-INVENTORY.md`: PG 17.11 @10.0.11.4, public
schema empty, platform schemas present, pg_net/supabase_vault installed,
pg_cron available-not-installed, roles stock). Draft 007 excluded (commented,
separate approval). Draft 010 (Link Previews) out of scope for this sequence.

## Verdict
**Safe to replay in the proposed order on the fresh staging instance**, one file
at a time with stop-on-first-error, after a pre-replay `pg_dump` snapshot.
No migration edits are required before staging execution. Residual risks and
watch-items are listed per file below; none is a blocker for staging, two must
be carried as execution-time checks (storage-bucket inserts, CLI history gap).

## Filename / ordering / duplicate verification
- Base (13, replay in filename order — they are a deliberate fix-up chain, do not skip):
  `20251229110340` (core schema) → `20251229112145` (has_role guard) →
  `20251229115937` (portfolio bucket) → `20251229124019` (site-assets bucket) →
  `20251229163043` (profiles policies) → `20251229163134` (leads policy) →
  `20251230070559` (search_path hardening) → `20251230070703` (policy recreation) →
  `20260102194138` (webhook_logs) → `20260113083251` (job_applications+resumes) →
  `20260114073443` (job_openings) → `20260204091207` (favicon object delete) →
  `20260204091526` (branding favicon URL update).
- Drafts in order: `001` (enum, alone) → `002` → `003` → `004` → `005` → `006` → `008` → `009`.
- Duplication check: no draft re-creates a base object under a conflicting name.
  Intentional replacements are guarded: draft 002 `CREATE OR REPLACE handle_new_user`
  (trigger OID preserved), its profiles policy DROP-IF-EXISTS matches the base-final
  policy name from file 1 (never dropped by later base files); 003/006/009 triggers
  DROP-IF-EXISTS; 002 indexes/constraints `IF NOT EXISTS`; 001 value additions are
  disjoint from base enum values. Base files 5/6/8 intentionally drop+recreate the
  same policy names — replaying all 13 in order reproduces the intended final state.
- Non-idempotency (expected): base `CREATE TYPE/TABLE/POLICY` and bucket INSERTs
  (files 1,3,10) and draft 008/009 `CREATE TABLE` have no guards — **run once on a
  fresh DB**; a second run fails loudly (safe failure mode, snapshot protects us).

## Per-file findings (fail / expose / weaken / manual points)
| File | Replay-on-fresh-staging assessment |
|---|---|
| Base 1 `...10340` | Creates enums/tables/RLS/core policies incl. permissive `leads` INSERT `true` and public `site_content` SELECT. Correct as interim staging state; tightening happens in drafts/Stage 5. FKs to `auth.users` valid (auth schema present ✔). |
| Base 2 has_role guard | `current_setting('role',true)` guard — regression-test all 4 caller roles post-replay (known fragility, not a replay blocker). |
| Base 3/4 buckets | `INSERT INTO storage.buckets` — **watch item**: requires insert privilege on storage schema as `postgres` (DB owner + bypassrls per inventory ✔ expected to work; if RLS on buckets blocks it, STOP — do not improvise grants mid-run). Policies reference `public.has_role` (file 1 ✔). |
| Base 5/6/8 policy fixes | DROP-IF-EXISTS + recreate; order-dependent by design ✔. |
| Base 7 search_path | Clean hardening ✔ (later drafts rely on this function version). |
| Base 9 webhook_logs | Creates the anon-INSERT policy that draft 005 later removes — do not skip 005. |
| Base 10 job_applications+resumes | Bucket INSERT has no ON CONFLICT (fresh ✔). SELECT/UPDATE policies omit `TO authenticated` — effectively admin-only via EXISTS/`auth.uid()` null for anon; style inconsistency only, no hole found. |
| Base 11 job_openings | Clean ✔ (two overlapping SELECT policies, permissive OR — intended). |
| Base 12/13 data ops | DELETE/UPDATE match zero rows on fresh staging — harmless no-ops. File 13 contains a **public** favicon URL literal (not a secret). **Manual note:** never re-run 13 on production (it would rewrite branding to a cloud URL). |
| Draft 001 enum | `ADD VALUE IF NOT EXISTS` ✔ PG17. Execute via psql autocommit in its own session; do not wrap with other files in one transaction/statement batch that also uses the new values (none do). |
| Draft 002 | Deps: base complete (leads/profiles/policies, `update_updated_at_column`, `has_role`). `source` DEFAULT `'website'` is inside its own CHECK allowlist ✔. CHECKs `NOT VALID` — on empty tables can be VALIDATE-d immediately after (optional step). Backfill UPDATE is no-op on empty data ✔. Minor inconsistency (non-blocking): CHECK allows source `'career'`; RPC 004 does not (careers use `job_applications`) — align at Stage 5. New FK `status_changed_by→auth.users` valid ✔. |
| Draft 003 | Fresh staging: copies 0 rows (expected; seed test rows only if testing the copy itself). Explicit REVOKE/GRANT set makes outcome deterministic ✔. Category note: `integration_settings` becomes admin-SELECT/service-write only. |
| Draft 004 RPC | Deps: 002 columns. `search_path=''` with fully-qualified refs ✔; no dynamic SQL ✔; advisory-lock dedup ✔. EXECUTE service_role-only ✔. **Residual by design:** commented `REVOKE INSERT ON leads` stays OFF until Stage-5 frontend cutover — until then anon direct INSERT (base policy) remains possible *on staging* (private instance, test data only — accepted, tracked). |
| Draft 005 | Single DROP POLICY IF EXISTS ✔. Verify post-run: service-role insert into webhook_logs still works (Stage 5/6 test). |
| Draft 006 | INVOKER triggers mutate NEW only — no recursion ✔. Coexists with base `update_*_at` triggers (disjoint columns) ✔. `auth.uid()` is schema-qualified, safe under `search_path=''`. |
| Draft 008 | Table+atomic RPC ✔, lock order ip→email ✔, EXECUTE service-only ✔. `CREATE TABLE` unguarded (one-shot fresh ✔). Retention/cron is comment-only — no dependency at replay. |
| Draft 009 | FK→leads ✔ (after base). Enqueue trigger SECURITY DEFINER, `search_path=''` ✔. Grace period prevents processor/immediate-attempt race ✔. Admin UPDATE policy present for manual retry ✔. |

## Extensions, roles, grants, secrets, env prerequisites
- **Extensions required by SQL:** none beyond PG17 core (`gen_random_uuid`, `md5`
  are core in PG13+). `pgcrypto`/`uuid-ossp` present but not required by these files.
- **`pg_cron` — flagged explicitly:** no base/draft migration uses it (009 references
  it only in comments). Safest option: **do not install now.** Stage 6 scheduler
  decision (separate approval): (a) external Coolify scheduled job curling the
  processor function with a secret from env — no DB extension, no server restart; or
  (b) `CREATE EXTENSION pg_cron` (binary available 1.6.4 ✔ verified) — but pg_cron
  typically also requires `shared_preload_libraries` (check at Stage 6 via
  `SHOW shared_preload_libraries`, may need postgres config + restart on the
  Coolify-managed instance — higher risk). Recommendation: (a) unless (b) proves preloaded.
- **Roles:** run as `postgres` (owner, bypassrls per inventory) via tunnel ✔.
  Drafts reference `anon/authenticated/service_role` — all exist ✔.
- **Secrets in SQL:** none. Draft 003 copies data-dependent values; base 13 contains
  a public URL. No credentials in any file ✔.
- **Env needed at execution:** only `STAGING_DB_*` (already local ✔) for psql;
  no app secrets for migrations themselves.

## Execution checklist (staging only, per file)
Preconditions for the whole run: fresh-empty public schema re-verified ✔ ·
pre-replay full `pg_dump` snapshot taken · `ON_ERROR_STOP=1` · stop on first error ·
one file per psql invocation · record output per file.

| File | Expected changes (staging) | Verification SQL (read-only, post-file) | Rollback |
|---|---|---|---|
| Base 1 | 2 enums, 4 tables, RLS, has_role/handle_new_user/update_updated_at fns+triggers, core policies | tables/policies list (inventory queries §RLS) | Restore snapshot (fresh) |
| Base 2 | has_role replaced | `pg_get_functiondef` sanity / role-matrix smoke | Snapshot |
| Base 3–4 | buckets `portfolio`, `site-assets` + 8 storage policies | `select id,public from storage.buckets` | Snapshot |
| Base 5–6, 8 | final profile/leads/user_roles SELECT policies | `pg_policies` filter names | Snapshot |
| Base 7 | hardened trigger fn | `prosecdef=false, proconfig` contains search_path | Snapshot |
| Base 9 | webhook_logs + 3 policies | table+policies present | Snapshot |
| Base 10 | job_applications + `resumes` (private, 5MB, mime list) + 3 policies + trigger | bucket row + limits; policies | Snapshot |
| Base 11 | job_openings + 5 policies + trigger | table+policies | Snapshot |
| Base 12–13 | no-ops on fresh | rowcounts unchanged (0) | n/a |
| 001 | lead_status 7 values | pg_enum labels incl. legacy `in_progress` | Additive — leave (app revert safe) |
| 002 | +5 leads cols, 4 NOT VALID checks, 7 indexes, DELETE policy, FK cols/backfill, role-insert trigger fn | columns/indexes/constraints catalog; `VALIDATE` optional on empty | Drop listed objects or snapshot |
| 003 | integration_settings (+0 rows fresh), RLS/grants, trigger | anon REST SELECT denied; grants catalog | Drop table |
| 004 | inquiry_rate_limits + submit_inquiry (service-only EXECUTE) | function grants catalog; anon RPC denied via REST | Drop fn+table |
| 005 | webhook anon-INSERT policy gone | absence in pg_policies; service insert works (later test) | Recreate permissive policy (staging only) |
| 006 | 2 audit trigger fns + 2 triggers | pg_trigger list; smoke UPDATE on a staging test lead sets status_changed_* once | Drop triggers/fns |
| 008 | submit_attempts + record_submit_attempt (service-only) | grants catalog; concurrency test at Stage 5 | Drop fn+table (undeploy edge fn first) |
| 009 | inquiry_notifications + enqueue trigger (+2min grace) | insert staging test lead → 2 outbox rows; unique violation on manual dup insert; delete test lead cascades | Drop trigger→fn→policies→table |

## Uncertainties / missing evidence (explicit)
1. **Storage-schema privilege path** for bucket INSERTs as `postgres` on this
   self-hosted build — expected OK (owner+bypassrls), proven only at execution (stop-on-error protects).
2. **Migration-history gap:** psql replay leaves `supabase_migrations.schema_migrations`
   absent; a future `supabase db push` would try to replay everything and fail on
   non-idempotent base files. Mitigation (separate gated step at Stage 3): either seed
   history rows for the 13 base + drafts after successful replay (DML — needs its own
   approval; CLI schema format to confirm against installed CLI version), or switch
   execution to the Supabase CLI. Decide at G2 before running.
3. **`pg_cron` preload status** unknown (`shared_preload_libraries` unchecked — read-only
   query available at Stage 6; irrelevant to this migration set).
4. **Plan doc drift:** `STAGING-EXECUTION-PLAN.md` "current verified state" predates
   tooling install + inventory — refresh it as the first execution-session task.
5. Role-matrix behavior of hardened `has_role` (base 2) on PG17/self-hosted — verify
   with the §3 matrix tests immediately after base replay, before drafts.
6. Draft 010 (Link Previews) reviewed separately at Stage 8; not part of this sequence.

## Bottom line
Order 13 base (filename order) → 001 → 002 → 003 → 004 → 005 → 006 → 008 → 009 is
**dependency-correct and replay-safe on the verified fresh staging instance**, with
snapshot-first + stop-on-error + per-file verification. Production untouched.
**Stopped here — no SQL executed. Awaiting explicit staging-execution approval.**
