# Supabase Multi-Tenant RLS Three-Account Test Harness

![Supabase RLS Harness](https://github.com/NancyDev-Debug/supabase-rls-three-account-harness/actions/workflows/rls-tests.yml/badge.svg)

An anonymized PostgreSQL / Supabase Row Level Security (RLS) reference schema and automated **13-assertion pgTAP** test suite verifying tenant and role isolation across three personas: **Consultant**, **Client Contributor**, and **Unaffiliated Outsider**.

*Reference template using synthetic data, placeholder UUIDs, and `.test` email addresses—no client data or secrets are included.*

## Why This Exists
Many fast-shipped or AI-generated Supabase apps rely on UI-only checks instead of database-enforced RLS, or accidentally run tests as the `postgres` superuser (which bypasses RLS). This harness impersonates real `authenticated` JWT sessions (`request.jwt.claims`) and checks both `42501` permission blocks and silent `0 rows affected` denials.

## Access Control Matrix

| Role | Read Shared Docs | Read Internal Docs | Approve Docs | Delete Docs | Cross-Tenant Access |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Consultant (Tenant A)** | Allow | Allow | Allow | Allow (policy) | Deny (0 rows) |
| **Client Contributor (Tenant A)** | Allow | Deny | Deny (`42501`) | Deny (0 rows) | Deny (0 rows) |
| **Unaffiliated Outsider** | Deny (0 rows) | Deny (0 rows) | Deny (0 rows) | Deny (0 rows) | Deny (`42501` / 0 rows) |

## Security Patterns Demonstrated
- Schema-wide check verifying `rowsecurity = true` on all `public` tables
- `SECURITY DEFINER` membership helper locked with `set search_path = ''`
- Indexed RLS filter columns (`org_id`, `user_id`, `created_by`) and `(select auth.uid())` wrapping
- Positive control assertions alongside negative denials to catch misconfigured policies

## Run Locally (3 Commands)
Requires Docker Desktop and the Supabase CLI (also runs automatically in GitHub Actions on every push to `main`).

```bash
supabase start
supabase db reset
supabase test db
```

## Documentation

- **[Technical Walkthrough](docs/technical-walkthrough.md)** — explains the three test identities, all 13 pgTAP assertions, RLS policy patterns, local test commands, CI workflow, and how this approach maps to a scoped client audit.
