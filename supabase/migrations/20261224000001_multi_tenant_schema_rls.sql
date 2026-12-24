-- Multi-tenant B2B workspace schema (anonymized reference)
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('consultant', 'client_contributor')),
  unique (org_id, user_id)
);

create table public.project_documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  title text not null,
  is_internal_only boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved')),
  created_at timestamptz not null default now()
);

create index org_members_user_org_idx on public.org_members (user_id, org_id, role);
create index project_documents_org_idx on public.project_documents (org_id);
create index project_documents_created_by_idx on public.project_documents (created_by);

alter table public.organizations enable row level security;
alter table public.org_members enable row level security;
alter table public.project_documents enable row level security;

create or replace function public.has_org_role(target_org uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.org_members m
    where m.org_id = target_org
      and m.user_id = (select auth.uid())
      and m.role = any(allowed_roles)
  );
$$;

create policy "Members can view own organizations"
  on public.organizations for select
  to authenticated
  using (public.has_org_role(id, array['consultant', 'client_contributor']));

create policy "Members can view roster in own org"
  on public.org_members for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_org_role(org_id, array['consultant'])
  );

create policy "Org members can read permitted documents"
  on public.project_documents for select
  to authenticated
  using (
    public.has_org_role(org_id, array['consultant'])
    or (
      public.has_org_role(org_id, array['client_contributor'])
      and is_internal_only = false
    )
  );

create policy "Permitted members can create documents"
  on public.project_documents for insert
  to authenticated
  with check (
    created_by = (select auth.uid())
    and (
      public.has_org_role(org_id, array['consultant'])
      or (
        public.has_org_role(org_id, array['client_contributor'])
        and is_internal_only = false
        and status in ('draft', 'submitted')
      )
    )
  );

create policy "Permitted members can update documents"
  on public.project_documents for update
  to authenticated
  using (
    public.has_org_role(org_id, array['consultant'])
    or (
      public.has_org_role(org_id, array['client_contributor'])
      and created_by = (select auth.uid())
      and is_internal_only = false
    )
  )
  with check (
    public.has_org_role(org_id, array['consultant'])
    or (
      public.has_org_role(org_id, array['client_contributor'])
      and created_by = (select auth.uid())
      and is_internal_only = false
      and status <> 'approved'
    )
  );

create policy "Consultants can delete org documents"
  on public.project_documents for delete
  to authenticated
  using (public.has_org_role(org_id, array['consultant']));
