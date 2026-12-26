# Production Promotion Plan — Stage 4/5 to Supabase Cloud (NOT approved yet)

Decision (owner, 2026-12-26): **Option A — Supabase Cloud remains production.**
Self-hosted Coolify Supabase stays staging-only and is never promoted.
Nothing in this plan is executed without separate explicit approvals per gate.

## Current state (verified)
- Cloud production schema = base schema (pre-draft): 15 `site_content` sections,
  legacy lead_status enum (new/in_progress/closed), permissive base policies,
  no integration_settings / submit_inquiry / attempt limiter / outbox yet.
- Staging (self-hosted) has base + drafts 001–006,008,009 applied and tested (21/21).
- New frontend code (real role checks + Edge-only Contact submit) is **not yet
  production-ready against cloud** until Gate 2 below completes: admin sign-in will
  fail-closed (no verified admin role row known on cloud), and Contact submissions
  will fail honestly (no `submit-inquiry` function on cloud yet, direct insert removed).

## Gate 1 — Backup & baseline (owner)
- Dashboard backup/snapshot completed (date recorded) + optional `pg_dump` via
  connection string stored ONLY in a local gitignored file (never chat).
- Baseline SELECT counts (same query set as BACKUP-RESTORE-PROCEDURE §2) reported as numbers.
- Schema export (read-only credential ideally): `pg_dump --schema-only` of cloud →
  diff vs staging-after-21 to confirm exactly which draft objects are missing on prod
  and that base objects match (drift beyond data: wa-* sections are data, not schema).

## Gate 2 — Production migration (drafts only; base already present on cloud)
Order: `001 → 002 → 003 → 004 → 005 → 006 → 008 → 009` (007 excluded; B12/B13 already
in cloud history — **never re-run base files on production**).
Execution tooling decision point: Supabase CLI with owner-supplied local access token
(`SUPABASE_ACCESS_TOKEN` in a gitignored local file only) —
`supabase db push --project-ref <cloud-ref> --include-all` after copying drafts into
`supabase/migrations/` under promotion timestamps (SQL checksums unchanged, recorded in ledger),
one file per invocation with identity/category assertions via SQL Editor reads between files.
Alternative owner-run SQL Editor paste per file (history then manually reconciled — dispreferred).
Prechecks on prod data before constraints: distinct leads/job_applications statuses,
duplicate job titles, email-format outliers (002 CHECKs are NOT VALID until audited).

## Gate 3 — Edge Function (cloud)
- `supabase functions deploy submit-inquiry --project-ref <ref>` (CLI cloud path — different from self-hosted).
- Secrets via `supabase secrets set` (names only here): TURNSTILE_SECRET_KEY, ATTEMPT_HASH_KEY,
  RESEND_API_KEY, RESEND_FROM, ADMIN_NOTIFICATION_EMAIL (+ values from owner's local edge env file).
- Turnstile widget must allowlist the production domain (and staging test domain separately).

## Gate 4 — Cutover window (same-day sequence, owner approved)
1. Deploy frontend build with cloud `VITE_*` values (Coolify build vars).
2. Rotate n8n webhook path in n8n; update `integration_settings.webhook_settings` value
   (owner-run SQL Editor UPDATE on cloud — value never in chat); verify one test inquiry end-to-end
   with designated recipient; only then strip legacy keys from `site_content` (draft 003 commented cleanup).
3. Create/verify production admin user + `user_roles` admin row (owner dashboard + approval).
4. Enable commented `REVOKE INSERT ON public.leads FROM anon, authenticated` (draft 004 cutover)
   **only after** E2E passes (TEST-PLAN §1.7–1.11 adapted to cloud, test lead cleanup afterwards).
5. Disable public signup in cloud Auth settings (after admin verified).

## Gate 5 — Domain (separate approval)
Point `canvascartel.in` A record to the Coolify server (from 185.158.133.1), preserve
MX/SPF/DKIM/DMARC untouched, add domain in Coolify for the new app, verify HTTPS cert,
then final verification suite (master prompt Part 9/Part 18).

## Rollback
- DB: restore pre-promotion snapshot (dashboard point-in-time / pg_restore — owner-executed, destructive, separate approval).
- Edge: redeploy previous function bundle (store bundle before deploy).
- Frontend: Coolify redeploy previous deployment.
- Webhook: revert integration_settings value (previous URL kept in password manager until rotation verified).

**No production schema/data changes, function deploys, or DNS changes are authorized by this plan itself.**
