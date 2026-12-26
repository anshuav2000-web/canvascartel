-- STAGING/PRODUCTION REVIEW DRAFT — DO NOT APPLY WITHOUT OWNER APPROVAL
-- 012_super_admin_role.sql
--
-- Purpose: introduce distinct super_admin role for privileged integration/secret management.
-- Safe rollout: do NOT auto-promote existing admins. Owner manually assigns first super_admin.

DO $$ BEGIN
  ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'super_admin';
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Example manual bootstrap (RUN ONLY WITH OWNER APPROVAL, replace UUID):
-- insert into public.user_roles (user_id, role)
-- values ('<OWNER_USER_UUID>', 'super_admin')
-- on conflict do nothing;

-- After bootstrap, update admin-integrations authorization to require super_admin for
-- save/delete/test privileged actions (and allow admin read-only status if desired).
