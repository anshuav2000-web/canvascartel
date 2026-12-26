# G1/G2 Staging Report — Step 0 done, Step 1 pending credentials (no SQL executed)

Approval scope honoured: tooling + read-only inventory only. No DDL, no migrations,
no seed scripts, no production connection for writes (production not contacted by
database tooling at all in this step).

## Step 0 — Tooling: DONE (evidence)
- Installed PostgreSQL 16.16 client tools via winget (`PostgreSQL.PostgreSQL.16`).
- Verified: `psql (PostgreSQL) 16.16`, `pg_dump (PostgreSQL) 16.16` at
  `C:\Program Files\PostgreSQL\16\bin\`.
- Note: the EDB installer may also have registered a local Windows PostgreSQL
  service on this PC. We do not use/start any local database; binaries only.
  Removable later via `winget uninstall PostgreSQL.PostgreSQL.16`.

## Step 1 — Staging inventory: BLOCKED on credentials file
- `.env.staging.db.local` created as a template (empty values, git-ignored —
  verified pattern `.env.*`). Owner fills values locally (guide in chat report).
- Until host/port/password are present: no TCP test, no `psql`, no catalog queries run.
- Queries queued for execution immediately after credentials exist (read-only):
  `select version();`, `pg_extension` list (pg_cron/pg_net/vault/pgcrypto),
  public/auth/storage table lists, `pg_policies`, `role_table_grants`, namespaces.
  Expected on fresh self-hosted staging: Supabase platform schemas only, no app tables.

## G2 — Schema comparison (preliminary, static)
Repo-expected base schema = `supabase/migrations/` (13 files, apply in filename order
to FRESH staging BEFORE drafts 001–009):

| # | File (prefix) | Creates/changes |
|---|---|---|
| 1 | 20251229110340 | enums, profiles, user_roles, leads, site_content, has_role, handle_new_user, updated_at triggers, core RLS |
| 2 | 20251229112145 | has_role cross-user guard hardening |
| 3 | 20251229115937 | `portfolio` bucket + storage policies |
| 4 | 20251229124019 | `site-assets` bucket + policies |
| 5 | 20251229163043 | profiles SELECT policy fixes |
| 6 | 20251229163134 | leads SELECT policy fix |
| 7 | 20251230070559 | update_updated_at_column search_path hardening |
| 8 | 20251230070703 | profiles/leads/user_roles policy recreation |
| 9 | 20260102194138 | webhook_logs table + policies |
| 10 | 20260113083251 | job_applications + `resumes` private bucket + policies |
| 11 | 20260114073443 | job_openings + policies |
| 12 | 20260204091207 | deletes one favicon storage object (data op — review before staging replay; harmless on fresh DB) |
| 13 | 20260204091526 | updates branding favicon URL in site_content (no-op on fresh DB: no row) |

Then drafts in order: 001 (alone) → 002 → 003 → 004 → 005 → 006 → 008 → 009
(010 later at Stage 8). Known production drift NOT represented above (live cloud DB):
15 site_content sections incl. code-unknown `wa-automation`, `wa_suppressions`,
`custom_package_builder`; numeric service IDs. Schema diff (prod vs staging-after)
requires the deferred production export — tracked, not blocking staging build.

Caveats for replay on fresh self-hosted staging: storage.objects policies in
migrations 3/4/10 assume Supabase storage schema exists (true on self-hosted);
`auth.users` FKs valid; migration 12's DELETE and 13's UPDATE are no-ops when
rows/objects absent (safe). Policy-name collisions cannot occur on a fresh DB.

## Next gate
Owner fills `.env.staging.db.local` (+ publishes staging PG port in Coolify per guide).
Then: TCP check → Step-1 inventory queries → **G1 report** → stop for separate
migration approval. Production untouched throughout.
