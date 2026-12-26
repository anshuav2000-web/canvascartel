# Mandatory Pre-Application Security Review — Drafts 001–006

Static line-by-line review by the development agent. **No SQL has been executed.**
Items marked FIXED were revised in the drafts this review pass; items marked
VERIFY must be confirmed against the live/staging schema in Stage 2 (repo
migrations are known to drift from production).

## File-by-file findings

### 001_lead_status_enum.sql — APPROVED as drafted
- `ALTER TYPE … ADD VALUE IF NOT EXISTS` ×4. Syntax valid on PG15/16 (Supabase).
- Run alone (owner decision): new values are not referenced anywhere in 001, so
  the PG restriction on using new enum values in the same transaction is satisfied.
- No dependencies on other drafts. Rollback: additive, leave in place.

### 002_integrity_and_indexes.sql — APPROVED with fixes applied
- `handle_new_user()`: SECURITY DEFINER + `SET search_path = public`; both inserts
  fully qualified; `ON CONFLICT (id)` / `(user_id, role)` inference matches the PK
  and the `UNIQUE(user_id, role)` constraint from migration 1. Owner role still
  inserted manually — auto-granting admin anywhere would be a critical flaw; none present. ✔
- profiles UPDATE policy recreated with `WITH CHECK (auth.uid() = id)` ✔.
  VERIFY on live schema: exact existing policy name (drop uses IF EXISTS; if the
  live name differs, remove the old-named policy manually or CREATE will collide).
- leads columns additive (`source` DEFAULT `'website'` is inside the CHECK allowlist) ✔.
- CHECK constraints added `NOT VALID` (owner condition: validate existing records
  first). Stage runbook: audit distinct statuses/lengths → backfill/map outliers →
  `VALIDATE CONSTRAINT` per constraint. Regex uses POSIX classes supported by PG ARE. ✔
- Indexes `IF NOT EXISTS`, non-concurrent (migration transaction) — brief write lock;
  acceptable on staging, note for production window.
- **FIXED:** job backfill `UPDATE…FROM` was nondeterministic with duplicate titles →
  rewritten as scalar subquery `ORDER BY created_at LIMIT 1` + duplicate-title precheck.
- `job_applications_status_ok` NOT VALID ✔ (distinct live statuses must be audited first).
- FK `job_opening_id … ON DELETE SET NULL` ✔; orphan `position` text retained for history.

### 003_integration_settings.sql — APPROVED with fixes applied
- RLS enabled; **one** SELECT policy for admins via `has_role`; no write policies for
  authenticated/anon. **FIXED:** explicit `REVOKE ALL … FROM PUBLIC/anon` +
  `GRANT SELECT TO authenticated` + `GRANT ALL TO service_role` added — Supabase
  project default privileges vary, and RLS alone does not help if table grants are
  absent (admin would get permission-denied) or overly broad.
- Copy via `INSERT…SELECT … ON CONFLICT DO NOTHING` — no secret literals in file ✔.
- VERIFY on staging: default-privilege grants on this table after creation
  (`information_schema.role_table_grants`); fresh staging has no `webhook_settings`
  rows to copy (expected — seed staging test rows; consumer code must tolerate absence).
- Secret removal from `site_content` stays commented until Stage 6 consumer
  verification (owner condition) ✔. Until then `site_content` remains the live
  source and remains publicly readable — accepted interim risk, tracked in checklist.

### 004_submit_inquiry_rpc.sql — APPROVED IN PRINCIPLE, fixes applied; one open design decision
- SECURITY DEFINER (required: anon has no table rights post-cutover). **FIXED:**
  `search_path` tightened `public → ''`; every object reference is schema-qualified
  (`public.leads`, `public.inquiry_rate_limits`); built-ins resolve via pg_catalog.
- No dynamic SQL; all inputs are bound variables → no SQL injection path ✔.
- Validation: name/email/message/source/phone checks present ✔. **FIXED:** added
  length caps for `p_company/p_service/p_budget/p_page_url` (previously unbounded).
- **FIXED:** dedup race — concurrent identical submissions could both pass the
  existence check. Added `pg_advisory_xact_lock(hashtext(v_hash))` before dedup
  (held to transaction end; PostgREST wraps the RPC call in one transaction).
- Honeypot returns NULL silently (no row, no oracle) ✔ by design; frontend must
  treat NULL as "accepted" UX-wise (documented in TEST-PLAN §1.4).
- Rate limit counts successful submissions per email (5/10 min) via
  `inquiry_rate_limits` (RLS on, no policies, explicit REVOKE/GRANT added) ✔.
  `ip_hash` is NULL by design (IP not reliably available in SQL RPC) — honest limitation.
- Error codes (`invalid_email`, `rate_limited`, …) are non-sensitive ✔.
- EXECUTE: revoked from PUBLIC/anon/authenticated, granted to `service_role` only ✔ (Option B revision).
- Direct `leads` INSERT revocation remains **commented** — enable only after
  staging cutover verification (owner condition) ✔.
- **RESOLVED (owner decision): Option (b) approved.** Stage 5 sole public entry
  point is a `submit-inquiry` Edge Function that verifies Cloudflare Turnstile
  tokens server-side (Siteverify, fail-closed) and then calls this RPC with the
  service-role client. Draft 004 revised accordingly: EXECUTE revoked from
  PUBLIC/anon/authenticated, granted to service_role only, so browser roles
  cannot bypass the Edge Function. Architecture + draft function:
  `docs/stage5-inquiry/`. Production deployment/execution remain unapproved.

### 005_webhook_logs_policy.sql — APPROVED as drafted
- Drops only the permissive anon INSERT. Verified in code: `send-webhook` writes
  logs with the service-role client (bypasses RLS) → legitimate logging preserved ✔.
  VERIFY on staging: run one test webhook via the function and confirm a log row appears.

### 006_audit_triggers.sql — APPROVED with fixes applied
- `track_lead_status_change`: BEFORE UPDATE, sets columns on NEW only, issues no
  nested UPDATE → **no recursion** ✔. Coexists with `update_leads_updated_at`
  (both mutate NEW; order-independent) ✔.
- `set_updated_by`: BEFORE INSERT/UPDATE on site_content, `COALESCE(auth.uid(), …)`
  keeps service-role writes NULL-safe ✔. No recursion ✔.
- **FIXED:** both trigger functions changed SECURITY DEFINER → INVOKER and
  `search_path = ''` (they touch no tables; `auth.uid()` is schema-qualified) —
  least privilege.
- Idempotent: `CREATE OR REPLACE` + `DROP TRIGGER IF EXISTS` ✔ (owner condition).

### 007_legacy_status_mapping.sql — UNCHANGED, commented out, separate approval required ✔

## Dependency & ordering verification

```
001 (enum values) ──► (007 optional data mapping, last, owner-gated)
002 (leads.source/page_url/status_changed_*, jobs FK/checks, indexes, role trigger)
 ├─► 004 (RPC inserts into leads.source/page_url)        [must run after 002]
 └─► 006 (triggers reference status_changed_*)           [must run after 002]
003 (integration_settings) — independent; consumer cutover + key-strip in Stage 6
005 (webhook_logs policy)  — independent; verify service-role logging after
```
No forward references. `has_role` (migration 1) is assumed present — VERIFY in live export.

## RLS / privilege verification (static expectation → staging test)

| Object | anon | authenticated (non-admin) | admin | service_role |
|---|---|---|---|---|
| `integration_settings` | denied (RLS+revoke) | denied (RLS; grant exists, policy filters) | SELECT ✔ / write ✗ | all ✔ |
| `inquiry_rate_limits` | denied | denied | denied (no policy) | all ✔ (+owner via RPC) |
| `submit_inquiry` EXECUTE | ✗ (denied — browser bypass closed) | ✗ | ✗ | ✔ (Edge Function) | Option B: only the Turnstile-verifying Edge Function calls the RPC |
| `leads` direct INSERT | ✔ **until cutover revoke** | ✔ until cutover | ✔ | ✔ |
| `leads` SELECT/UPDATE/DELETE | ✗ | ✗ | ✔ | ✔ |
| `webhook_logs` INSERT | ✗ after 005 | ✗ after 005 | ✗ | ✔ |

Every cell becomes a scripted staging assertion (TEST-PLAN §3) before promotion.

## Secrets via PostgREST — verification procedure (Stage 2)
1. Fresh staging: anon SELECT `integration_settings?select=*` → must return error/empty (permission denied or []).
2. Anon SELECT `site_content` sections list → confirm webhook keys absent **only after** Stage 6 strip; before that, this is the known interim exposure to re-verify at cutover.
3. Anon RPC `submit_inquiry` with missing/invalid fields → coded errors, no rows.
4. Confirm no PostgREST view/RPC leaks `integration_settings.value` (search schema for SECURITY DEFINER functions referencing it — only Stage 6 edge functions via service client).
5. `npm audit` + secret scan of repo tree (redacted output) at Stage 2.

## Backup / recovery verification — PENDING owner prerequisites
Procedure defined in deployment proposal (dashboard backup + `pg_dump` export +
row-count record). **Cannot be verified until staging exists and a backup is taken.**
Stage 2 gate: restore the staging dump into a scratch database (or second staging
project) and diff row counts before any production planning. No migration in this
set is destructive (addsitive columns/tables/policies/enum values; data UPDATE only
in commented 007; key-strip commented in 003), which keeps rollback = app-image
revert + leave schema, or restore-from-backup as last resort.
