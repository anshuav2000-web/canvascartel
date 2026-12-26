-- STAGING REVIEW DRAFT — OPTIONAL DATA CHANGE, OWNER APPROVAL REQUIRED
-- DO NOT RUN BY DEFAULT. The application maps legacy 'in_progress' to the
-- display label "Contacted" without touching data.
-- Run only if the owner explicitly approves normalising stored values, AFTER:
--   (1) 001_lead_status_enum.sql has committed, (2) a fresh backup exists,
--   (3) UI is deployed that understands 'contacted'.
-- This is effectively one-way once new 'contacted' rows exist.

-- UPDATE public.leads SET status = 'contacted' WHERE status = 'in_progress';
