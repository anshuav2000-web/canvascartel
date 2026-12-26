# Staging Migration Drafts — DO NOT APPLY TO PRODUCTION

These files are **review drafts**. They live outside `supabase/migrations/` on
purpose so `supabase db push` / CI cannot apply them accidentally. the owner
applies them to the **staging** project only, runs `docs/testing/TEST-PLAN.md`,
and only then are identical files (renamed with timestamps) promoted.

## Prechecks (run on staging AND, read-only, on production before planning)

```sql
SELECT status, count(*) FROM public.leads GROUP BY 1;
SELECT status, count(*) FROM public.job_applications GROUP BY 1;
SELECT section FROM public.site_content ORDER BY 1;
SELECT count(*) FROM public.user_roles WHERE role = 'admin';
SELECT policyname, cmd, roles FROM pg_policies
 WHERE schemaname = 'public' ORDER BY tablename, policyname;
```

## Order & notes

| File | Purpose | Transaction note | Rollback |
|---|---|---|---|
| `001_lead_status_enum.sql` | Add `pending, contacted, qualified, converted` to `lead_status` | **Run alone.** PG allows ADD VALUE in a transaction (PG12+) but the new values cannot be *used* in the same transaction — hence separate file | Additive only; leaving values in place is harmless (app revert is safe) |
| `002_integrity_and_indexes.sql` | Role-insert trigger, profiles WITH CHECK, leads columns/CHECKs/indexes/DELETE policy, job status CHECK (NOT VALID), `job_opening_id` FK + backfill | Idempotent (`IF NOT EXISTS` / conflict-safe) | Columns/policies additive; FK can be dropped; CHECK NOT VALID can be dropped before validation |
| `003_integration_settings.sql` | New secrets table + RLS + copy webhook/career settings out of public `site_content` | Copies via INSERT...SELECT (no literal secrets in file) | Drop table (test on staging first); public rows remain until app cutover (Stage 6) |
| `004_submit_inquiry_rpc.sql` | `submit_inquiry()` + rate-limit table (Option B: EXECUTE to **service_role only**; sole caller is the Turnstile-verifying Edge Function) | Direct anon INSERT revocation is **commented out** — enable only after frontend cutover verified on staging | Drop function/table; grants reversible |
| `005_webhook_logs_policy.sql` | Drop anon INSERT policy on `webhook_logs` | Verify first: `send-webhook` logs with service-role key (bypasses RLS) ✔ in code | Recreate permissive INSERT policy |
| `006_audit_triggers.sql` | `status_changed_at/by` trigger; `site_content.updated_by` from `auth.uid()` | — | Drop triggers/functions |
| `008_edge_attempt_limiter.sql` | `submit_attempts` table + atomic `record_submit_attempt` RPC for Edge-Function rate limiting (acceptance check 2) | Independent; apply **before** deploying `submit-inquiry` to staging (function fails closed without it) | Undeploy function first, then drop RPC + table |
| `009_notification_outbox.sql` | `inquiry_notifications` outbox + enqueue trigger on `leads` (acceptance check 3) | After 002/004 (trigger fires on RPC lead inserts) | Drop trigger → function → policies → table (leads unaffected) |

| `010_link_previews.sql` | Link Preview Manager table + RLS (Part 11 feature; design: `docs/link-preview/DESIGN.md`) | After 006 (reuses `set_updated_by`); independent of inquiry chain | Drop triggers/policies/table (metadata only; prerender falls back to defaults) |

Full ordering: 001 (alone) → 002 → 003 → 004 → 005 → 006 → 008 → 009 →
Stage 5 deploy `submit-inquiry` (staging); 010 after 006 when Stage 8 builds
the Link Preview Manager. Final static review of 008/009 +
Edge Function: `FINAL-REVIEW-008-009.md`.
| `007_legacy_status_mapping.sql` | **OPTIONAL data change:** `in_progress → contacted` | Run only after 001 committed AND UI handles both values. Default plan: UI maps legacy value for display; this file is owner-approved only | Reversible only by UPDATE back before new `contacted` rows are created — treat as one-way; backup first |

After applying on staging: regenerate client types
(`supabase gen types typescript --project-id <staging-ref> > src/integrations/supabase/types.ts`
on a branch — never overwrite prod types from staging schema) and run the full
TEST-PLAN §1–§5 suites as anon / non-admin / admin.

Production promotion (Stage 10, owner approval required): take backup → export
schema diff live-vs-staging → apply files in order → smoke tests → keep
`007` optional/skipped unless owner approves the data change.
