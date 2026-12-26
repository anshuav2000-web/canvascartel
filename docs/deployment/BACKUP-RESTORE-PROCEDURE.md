# Production Backup & Restore Procedure (verification pending — owner evidence required)

Production = Supabase Cloud (`dsuvcvbtxdftlbhuvsnv.supabase.co`, verified from git HEAD `.env`).
Staging = separate self-hosted Supabase on Coolify (`…sslip.io`, verified empty/fresh).

> Status: **NOT YET VERIFIED.** No backup has been inspected or restore-tested yet.
> The steps below are the exact procedure; "verified" requires the evidence items
> in §4. Never restore over production.

## 1. Create / confirm a production backup (owner, Supabase dashboard)
1. Supabase dashboard (production project) → **Database → Backups**.
2. Confirm a completed backup exists (note its date), or create one now and wait
   for completion. (Point-in-time/logical availability depends on plan — record
   what the dashboard shows; do not paste keys.)
3. Optional Belt-and-braces logical dump (owner's machine, needs PostgreSQL tools
   or Supabase CLI — not installed on the agent machine):
   - Dashboard → **Database → Connection string** → URI form.
   - Save it ONLY in a local gitignored file (e.g. `.env.backup.local`, already
     covered by `.env.*` ignore rules). Never in chat, never committed.
   - Run: `pg_dump "$DATABASE_URL" -Fc -f prod-backup.dump` (store outside repo).

## 2. Record production baseline counts (owner, read-only SQL in prod dashboard)
Run these **SELECT-only** queries in the production SQL Editor and report only the numbers:
```sql
select section from public.site_content order by section;          -- expect 15 rows
select count(*) from public.leads;
select count(*) from public.job_applications;
select count(*) from public.job_openings;
select count(*) from public.webhook_logs;
select count(*) from public.profiles;
select count(*) from public.user_roles;                            -- + admin-row check in §3
select status, count(*) from public.leads group by status;
select status, count(*) from public.job_applications group by status;
```

## 3. Restore verification (staging/scratch ONLY — never production)
1. Restore the backup/dump into the **staging** instance (Supabase Dashboard →
   Database → Backups → Restore, choosing staging project for cloud-to-cloud;
   for self-hosted staging: owner restores via Coolify/Postgres tooling or
   `pg_restore` into the staging database ONLY).
2. Re-run the §2 count queries on staging; they must match production counts.
3. Confirm `site_content` sections list matches (15 known sections).
4. Record: restore date, counts match Y/N, any warnings. **Do not point the
   website or `.env` at restored data beyond staging tests.**

## 4. Evidence required to mark this VERIFIED
- [ ] Completed backup exists (date/time from dashboard)
- [ ] Baseline counts reported (§2)
- [ ] Restore into staging completed + counts match (§3)
- [ ] Rollback note: production untouched throughout; scratch restore discarded/recreated as needed

## 5. Rotation sequencing warning (n8n)
Do **not** rotate the n8n webhook path until the Stage 6/7 cutover window:
production forms currently read the URL from `site_content` (browser fetch), so
rotating the path first would silently break live notifications. Correct sequence
(Stage 7, owner-approved window): migrate consumers server-side on staging →
verify → update production secret in the same window → rotate path → verify → strip legacy value.

## 6. Coolify token
Rotate in Coolify dashboard (revoke old, issue new, store in password manager).
Current working tree contains no token references (verified by pattern sweep);
git history still contains the old token in the initial commit — rotation, not
history rewrite, is the remediation. Confirm to agent with "rotated" only.
