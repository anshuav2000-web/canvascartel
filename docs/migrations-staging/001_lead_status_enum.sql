-- STAGING REVIEW DRAFT — DO NOT APPLY TO PRODUCTION WITHOUT OWNER APPROVAL
-- 001: Extend lead_status enum (approved values: new, pending, contacted,
-- qualified, converted, closed). Legacy 'in_progress' is retained.
-- Run ALONE: new enum values must not be used in the same transaction.
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'pending';
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'contacted';
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'qualified';
ALTER TYPE public.lead_status ADD VALUE IF NOT EXISTS 'converted';
