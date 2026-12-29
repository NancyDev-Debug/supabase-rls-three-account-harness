# Supabase Multi-Tenant RLS Harness — Technical Walkthrough

**Purpose:** Explain how the three-account test harness checks database-enforced tenant and role isolation, and how the same approach can be applied during a client RLS audit.

**Reference repository:** https://github.com/NancyDev-Debug/supabase-rls-three-account-harness

**Scope note:** This is a walkthrough of an anonymized reference project using synthetic records and placeholder identities. It is not an audit or certification of any client's production application.

---

## 1. The problem being tested

In a multi-tenant application, users from one organization must not be able to read or modify another organization's records. Permissions also need to reflect each person's role inside their own organization.

Hiding a button in the frontend is not sufficient. The database must enforce the rules even when a user sends a request directly to the API.

This harness demonstrates database-level Row Level Security (RLS) using Supabase/PostgreSQL policies and automated pgTAP assertions.

## 2. The example data model

The reference schema contains three tables:

- `organizations` — tenant records.
- `org_members` — associates authenticated users with organizations and their roles.
- `project_documents` — organization-owned documents, including an `is_internal_only` flag and a workflow `status`.

The membership roles are `consultant` and `client_contributor`. Each membership is unique per organization and user. The document table records both its organization (`org_id`) and creator (`created_by`).

The migration enables RLS on all three tables. It also creates indexes for membership and document filter columns used by policy checks.

## 3. The three test identities

The automated test seeds three synthetic users and then changes the authenticated JWT subject used by the database session.

| Test identity | Membership | Expected access |
|---|---|---|
| Consultant | Consultant in Tenant A | Can read Tenant A's internal and shared documents; can perform consultant-authorized actions. |
| Client Contributor | Contributor in Tenant A | Can read shared documents, but not internal-only documents; cannot approve or delete documents under the tested rules. |
| Unaffiliated Outsider | No membership in Tenant A | Cannot see Tenant A's organization or documents and cannot write to Tenant A. |

The outsider uses a `.test` email and is deliberately not inserted into Tenant A's membership table. The fixture contains one demo organization and two documents: one internal document and one shared document.

## 4. How the test avoids a misleading result

A common testing mistake is to run every query as a database superuser. Superusers can bypass RLS, so that does not represent what an ordinary signed-in user can do.

The harness seeds its synthetic fixtures, then switches to the `authenticated` database role and sets the JWT claim values for each test identity. The policies therefore evaluate the request as the selected authenticated user.

The tests check two important denial behaviours:

- **SQLSTATE `42501`:** PostgreSQL rejects a write because the policy does not permit it.
- **Zero rows affected:** an UPDATE or DELETE can be filtered by RLS and affect no rows, without changing the protected record.

Both outcomes matter. A security check that only looks for thrown errors can miss silent row filtering.

## 5. What the 13 automated assertions check

The committed pgTAP test file has a plan of 13 assertions. At a high level, they cover:

1. Confirm that every table in the `public` schema has RLS enabled.
2. Confirm that the consultant can read both Tenant A documents.
3. Confirm that the consultant can approve the contributor's document.
4. Confirm that the contributor can read the permitted shared document.
5. Confirm that the contributor cannot read internal-only documents.
6. Block a contributor from inserting a document already marked approved.
7. Block a contributor from approving an existing document.
8. Confirm that a contributor's attempted delete affects zero rows.
9. Confirm that the outsider cannot see Tenant A's organization.
10. Confirm that the outsider cannot read Tenant A's documents.
11. Block the outsider from inserting into Tenant A.
12. Confirm that the outsider's attempted update affects zero rows.
13. Confirm that the outsider's attempted delete affects zero rows.

The suite includes both permitted and denied actions. The committed test file is a focused demonstration, not an exhaustive test of every possible operation, role, table, or application endpoint. For a client engagement, the test matrix must be adapted to the client's actual schema and intended business rules.

## 6. Security patterns demonstrated

### Database-enforced policies

The example defines separate policies for SELECT, INSERT, UPDATE, and DELETE on `project_documents`. For example, contributors can read documents only when they belong to the document's organization and the document is not internal-only.

### Membership helper

The `has_org_role` helper checks whether `auth.uid()` has an allowed role in the target organization. It is declared `SECURITY DEFINER` and uses `set search_path = ''`, which avoids relying on a mutable search path inside the privileged function.

### Creator and workflow checks

Write policies verify the creator identity and constrain what contributors may submit or update. The contributor cannot create a document in the approved state or approve an existing document themselves.

### Positive and negative controls

A reliable test suite should prove that intended access still works as well as proving that forbidden access is blocked. Otherwise, a policy that denies everyone could appear secure while breaking the application.

## 7. Run the harness locally

Requirements:

- Docker Desktop running.
- Supabase CLI installed.
- The repository cloned locally.

From the repository directory, run:

```bash
supabase start
supabase db reset
supabase test db
```

`supabase db reset` rebuilds the local database from the project's migrations and seed setup. `supabase test db` executes the pgTAP database tests. Review the output and confirm that all 13 planned assertions pass.

The repository also includes a GitHub Actions workflow at `.github/workflows/rls-tests.yml`. It starts a Supabase local stack and runs `supabase test db` on pushes to `main` and pull requests. This makes the test suite repeatable as the reference project changes.

## 8. How this maps to a client RLS audit

The reference harness demonstrates the testing method. A paid client audit applies that method to the client's own sanitized schema, policies, roles, and business rules.

A practical audit sequence is:

1. **Map the data:** identify tenant-owned tables, membership relationships, creator/owner columns, and sensitive records.
2. **Map expected permissions:** document which roles may SELECT, INSERT, UPDATE, and DELETE each resource, including any special workflow transitions.
3. **Inspect policy coverage:** check whether RLS is enabled and whether policies match the intended role and tenant boundaries.
4. **Test with distinct identities:** use separate authenticated test users for an authorized role, a restricted role, and a user with no relevant membership. Add more roles where the application requires them.
5. **Test positive and negative cases:** verify that allowed actions work and disallowed cross-tenant or role-based actions are blocked.
6. **Record evidence:** capture the table, action, identity/role, expected result, observed result, and relevant SQLSTATE or row count.
7. **Report findings:** describe the risk and give a specific remediation recommendation. Re-test after any fix that is included in the engagement.

For the $119 audit offer, keep the scope aligned with the published package: a read-only review of up to eight tables, a focused three-account pgTAP test suite, and a prioritized findings report with recommended SQL fixes. Full remediation should be scoped separately unless it is explicitly included in the agreed package.

## 9. Example finding format

Use a consistent structure for every finding:

- **Finding ID / severity:** for example, `RLS-01 — High`.
- **Affected resource:** table, view, or storage object.
- **Identity and action:** which role/user attempted which operation.
- **Expected behaviour:** what the business rule requires.
- **Observed behaviour:** what the test actually returned.
- **Evidence:** minimal sanitized SQL/test output; never production personal data or secrets.
- **Impact:** what unauthorized access or workflow change could result.
- **Recommendation:** the policy or schema change to consider.
- **Retest:** the test that should pass after remediation.

Do not label a finding as exploitable unless the evidence supports that conclusion. Distinguish a confirmed issue from a design concern or an untested area.

## 10. Important boundaries

- The public repository is a synthetic reference harness, not a production client audit.
- Passing this suite does not prove that an entire application is secure. Other tables, views, RPC functions, Storage policies, Edge Functions, service-role paths, and application logic may require separate review.
- A real client audit must be based on the client's actual schema and expected permissions; do not reuse the reference matrix blindly.
- Request only sanitized schema, relevant migration/policy SQL, and non-sensitive repository context. Never request service-role keys, passwords, API secrets, `.env` files, or production customer data.
- Never promise absolute security. State exactly what was reviewed and tested.

---

## Repository files referenced

- `README.md` — project overview, access matrix, security patterns, and local run commands.
- `supabase/migrations/20261224000001_multi_tenant_schema_rls.sql` — sample tenant schema, membership helper, indexes, and RLS policies.
- `supabase/tests/database/01_rls_three_account_harness.sql` — 13 pgTAP assertions and three authenticated test identities.
- `.github/workflows/rls-tests.yml` — CI workflow that runs the database tests on pushes to `main` and pull requests.
