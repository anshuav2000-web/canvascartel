# Staging Database Inventory (read-only, executed via SSH tunnel)

Executed: read-only inspection only (`default_transaction_read_only=on` for the
whole session; SELECT/catalog queries only). Connection: `127.0.0.1:15432`
(SSH tunnel) → staging container `10.0.11.4:5432`, user `postgres`.
Password read from local `.env.staging.db.local` by the shell session only —
never printed or logged. **No DDL, no writes, no migrations were performed.**
Production was not contacted.

## Identity verification (tunnel terminates at the correct service)
| Check | Result |
|---|---|
| `version()` | PostgreSQL 17.11 (x86_64-pc-linux-gnu) |
| `current_database()` | `postgres` |
| `inet_server_addr()` | **`10.0.11.4`** — matches the verified staging container IP ✔ |
| `inet_server_port()` | `5432` |
| `current_user` | `postgres` |

## Schemas (15)
`_realtime, auth, extensions, graphql, graphql_public, information_schema, net,
pg_catalog, pg_toast, pgbouncer, public, realtime, storage, supabase_functions, vault`

## Tables (124 total — platform only; `public` is EMPTY)
Counts by schema: pg_catalog 64 · auth 27 · storage 12 · realtime 8 ·
_realtime 4 · information_schema 4 · net 2 · supabase_functions 2 · vault 1.
**`public` user tables: 0.** Storage buckets: **0**. Auth users: **0**.

## Public schema detail (all empty — fresh database confirmed)
| Category | Result |
|---|---|
| Tables / columns (`information_schema.columns`) | 0 rows |
| Constraints (PK/FK/CHECK/UNIQUE) | 0 rows |
| Indexes | 0 rows |
| RLS-enabled tables | 0 |
| Policies (`pg_policies`, all schemas) | 0 rows |
| Functions/procedures in `public` | 0 rows |
| Enum types in `public` | 0 rows |
| Table grants in `public` | 0 rows |

## Triggers (15 — all platform, none in `public`)
- `realtime.subscription`: `tr_check_filters` (BEFORE INSERT/UPDATE)
- `storage.buckets`: bucket-name length, versioning transition, lifecycle protection (×3), delete protection, policy-write wake, versioning-enable wake
- `storage.objects`: `protect_objects_delete`, `update_objects_updated_at`

## Extensions
Installed: `pg_net 0.20.4` ✔ · `pg_stat_statements 1.11` · `pgcrypto 1.3` ✔ ·
`plpgsql 1.0` · `supabase_vault 0.3.2` ✔ · `uuid-ossp 1.1`.
**`pg_cron`: available 1.6.4, NOT installed** (no `cron` schema) — Stage 6 will
need `CREATE EXTENSION pg_cron` (DDL, separate approval) or an external scheduler fallback.

## Roles (31 — stock self-hosted Supabase set)
Key rows: `postgres` (login, bypassrls) · `supabase_admin` (superuser) ·
`authenticator` (login) · `anon` / `authenticated` (no direct login, no bypassrls) ·
`service_role` (no direct login, **bypassrls** ✔ as designed) · `dashboard_user` ·
`supabase_auth_admin`, `supabase_storage_admin`, `supabase_realtime_admin`,
`supabase_functions_admin`, `supabase_read_only_user` (bypassrls), `pgbouncer`, `pg_monitor` family.

## Migration history
`supabase_migrations.schema_migrations` table: **absent** (no CLI migration history —
expected on a fresh self-hosted instance that has never run `supabase db push`).

## Implications for Stage 3 (staging build order)
1. Base schema must be created from repo `supabase/migrations/*` (13 files) first —
   drafts 001–009 all presuppose it.
2. `pg_net` + `supabase_vault` present ✔ (Stage 6 scheduler path viable after `pg_cron` install).
3. `gen_random_uuid()` available (PG17 core / pgcrypto present) — drafts' defaults OK.
4. No grants/policies to conflict with fresh application (clean replay expected).
5. Auth/storage platform schemas present and version-current (PG17 image) — repo
   storage policies (migrations referencing `storage.objects`/`storage.buckets`) should apply; verify at replay.

## Evidence level
**Live staging read-only verification** (actual catalog queries over the tunnel,
2026 session). Production not queried by database tooling in this step.
