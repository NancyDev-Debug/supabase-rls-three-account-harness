begin;
create extension if not exists pgtap;
select plan(13);

-- 1. Schema-wide guard: verify RLS is enabled on all public tables
select is(
  (
    select count(*)::int
    from pg_tables
    where schemaname = 'public'
      and rowsecurity = false
  ),
  0,
  'All public tables have Row Level Security enabled'
);

-- Seed 3 anonymized accounts + 1 org + 2 documents (as superuser before switching role)
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'consultant@tenant-a.test'),
  ('00000000-0000-4000-8000-000000000002', 'client@tenant-a.test'),
  ('00000000-0000-4000-8000-000000000003', 'outsider@tenant-b.test');

insert into public.organizations (id, name) values
  ('10000000-0000-4000-8000-000000000001', 'Tenant A Demo Org');

insert into public.org_members (org_id, user_id, role) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'consultant'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'client_contributor');

insert into public.project_documents (id, org_id, created_by, title, is_internal_only, status) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'Internal Audit Notes', true, 'draft'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Client SOP Draft', false, 'draft');

-- ============================================================
-- ACCOUNT 1: CONSULTANT (Tenant A)
-- ============================================================
set local role authenticated;
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-000000000001';
set local "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is(
  (select count(*)::int from public.project_documents),
  2,
  'Consultant sees both internal and shared documents in Tenant A'
);

with updated as (
  update public.project_documents
  set status = 'approved'
  where id = '20000000-0000-4000-8000-000000000002'
  returning 1
)
select is(
  (select count(*)::int from updated),
  1,
  'Positive control: Consultant can approve Client Contributor document (1 row affected)'
);

-- ============================================================
-- ACCOUNT 2: CLIENT CONTRIBUTOR (Tenant A)
-- ============================================================
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-000000000002';
set local "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}';

select is(
  (select count(*)::int from public.project_documents),
  1,
  'Client Contributor sees only non-internal documents (1 row)'
);

select is(
  (select count(*)::int from public.project_documents where is_internal_only = true),
  0,
  'Client Contributor cannot read Consultant internal-only documents'
);

select throws_ok(
  $$
    insert into public.project_documents (org_id, created_by, title, is_internal_only, status)
    values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'Self Approved', false, 'approved')
  $$,
  '42501',
  null,
  'Client Contributor is blocked from inserting pre-approved documents'
);

select throws_ok(
  $$
    update public.project_documents
    set status = 'approved'
    where id = '20000000-0000-4000-8000-000000000002'
  $$,
  '42501',
  null,
  'Client Contributor cannot self-approve an existing document'
);

with deleted as (
  delete from public.project_documents
  where id = '20000000-0000-4000-8000-000000000002'
  returning 1
)
select is(
  (select count(*)::int from deleted),
  0,
  'Client Contributor DELETE affects 0 rows (denied silently by RLS)'
);

-- ============================================================
-- ACCOUNT 3: UNAFFILIATED OUTSIDER (Tenant B / No Org)
-- ============================================================
set local "request.jwt.claim.sub" = '00000000-0000-4000-8000-000000000003';
set local "request.jwt.claims" = '{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}';

select is(
  (select count(*)::int from public.organizations),
  0,
  'Outsider cannot see Tenant A organization'
);

select is(
  (select count(*)::int from public.project_documents),
  0,
  'Outsider cannot read any Tenant A documents'
);

select throws_ok(
  $$
    insert into public.project_documents (org_id, created_by, title, is_internal_only, status)
    values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'Injected Row', false, 'draft')
  $$,
  '42501',
  null,
  'Outsider is blocked from inserting into Tenant A'
);

with updated as (
  update public.project_documents
  set title = 'Hacked'
  where id = '20000000-0000-4000-8000-000000000002'
  returning 1
)
select is(
  (select count(*)::int from updated),
  0,
  'Outsider UPDATE affects 0 rows'
);

with deleted as (
  delete from public.project_documents
  where id = '20000000-0000-4000-8000-000000000002'
  returning 1
)
select is(
  (select count(*)::int from deleted),
  0,
  'Outsider DELETE affects 0 rows'
);

select * from finish();
rollback;