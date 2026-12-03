import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryResult, QueryResultRow } from "pg";
import {
  buildCompanyPublicCorsHeaders,
  createCompanyDepartment,
  createCompanyJob,
  createCompanyMilestone,
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_SEED_JOBS,
  deleteCompanyDepartment,
  deleteCompanyJob,
  getAdminCompanyData,
  getPublicCompanyData,
  listCompanyDepartments,
  resetCompanySeedCacheForTest,
  slugifyCompanyValue,
  updateCompanyDepartment,
  updateCompanyJob,
  updateCompanyProfile,
  type CompanyDepartmentRow,
  type CompanyJobRow,
  type CompanyMilestoneRow,
  type QueryFn,
} from "./company.js";
import type { CurrentUser } from "./types.js";

function makeResult<T extends QueryResultRow>(rows: T[], rowCount = rows.length): QueryResult<T> {
  return {
    rows,
    rowCount,
    command: "SELECT",
    oid: 0,
    fields: [],
  };
}

const adminUser: CurrentUser = {
  oid: "oid-admin",
  name: "Aaryan Admin",
  email: "aaryan@meshdefend.ai",
  roles: ["admin"],
};

const memberUser: CurrentUser = {
  oid: "oid-member",
  name: "Team Member",
  email: "member@meshdefend.ai",
  roles: ["member"],
};

const viewerUser: CurrentUser = {
  oid: "oid-viewer",
  name: "Viewer",
  email: "viewer@meshdefend.ai",
  roles: ["viewer"],
};

const previewUser: CurrentUser = {
  oid: "local-preview",
  name: "Preview User",
  email: "",
  roles: ["admin", "approver"],
  preview: true,
};

const ENG_DEPT_ID = "11111111-1111-4111-8111-111111111111";
const GTM_DEPT_ID = "11111111-1111-4111-8111-111111111112";
const SEC_DEPT_ID = "11111111-1111-4111-8111-111111111113";

test("buildCompanyPublicCorsHeaders supports wildcard default and configured origins", () => {
  const open = buildCompanyPublicCorsHeaders("https://meshdefend.ai");
  assert.equal(open["Access-Control-Allow-Origin"], "*");
  assert.equal(open["Access-Control-Allow-Methods"], "GET, OPTIONS");

  const scoped = buildCompanyPublicCorsHeaders(
    "https://www.meshdefend.ai",
    "https://www.meshdefend.ai,http://127.0.0.1:3011",
  );
  assert.equal(scoped["Access-Control-Allow-Origin"], "https://www.meshdefend.ai");

  const blocked = buildCompanyPublicCorsHeaders("https://evil.example", "https://meshdefend.ai");
  assert.equal(blocked["Access-Control-Allow-Origin"], undefined);

  for (const localOrig of [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:5173",
    "http://127.0.0.1:4321",
    "http://[::1]:3005",
  ]) {
    const allowedLocal = buildCompanyPublicCorsHeaders(localOrig, "https://meshdefend.ai");
    assert.equal(allowedLocal["Access-Control-Allow-Origin"], localOrig);
  }
});

test("DEFAULT_SEED_JOBS stay clean without invented fluff", () => {
  assert.equal(DEFAULT_SEED_JOBS.length, 3);
  for (const job of DEFAULT_SEED_JOBS) {
    assert.equal(job.summary, "");
    assert.deepEqual(job.responsibilities, []);
    assert.deepEqual(job.requirements, []);
    assert.deepEqual(job.nice_to_have, []);
    assert.equal(job.status, "active");
  }
});

test("withCompanySchema auto-creates tables, handles 42703 column upgrades, seeds once, and filters public careers feed", async () => {
  resetCompanySeedCacheForTest();
  const recordedSql: string[] = [];
  let missingColumnThrown = false;

  const sampleDepartments = [
    {
      id: ENG_DEPT_ID,
      name: "Engineering",
      slug: "engineering",
      description: "",
      is_active: true,
      show_when_empty: false,
      sort_order: 10,
      active_job_count: 1,
      created_at: "2026-12-03T10:00:00.000Z",
      updated_at: "2026-12-03T10:00:00.000Z",
    },
    {
      id: GTM_DEPT_ID,
      name: "Go-To-Market",
      slug: "go-to-market",
      description: "",
      is_active: true,
      show_when_empty: false,
      sort_order: 20,
      active_job_count: 0, // Should be excluded when show_when_empty = false
      created_at: "2026-12-03T10:00:00.000Z",
      updated_at: "2026-12-03T10:00:00.000Z",
    },
    {
      id: SEC_DEPT_ID,
      name: "Security",
      slug: "security",
      description: "",
      is_active: true,
      show_when_empty: true, // Should remain visible even with 0 active jobs
      sort_order: 30,
      active_job_count: 0,
      created_at: "2026-12-03T10:00:00.000Z",
      updated_at: "2026-12-03T10:00:00.000Z",
    },
  ];

  const activeJob: Record<string, unknown> = {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "ai-engineer",
    title: "AI Engineer",
    department_id: ENG_DEPT_ID,
    department: "Engineering",
    department_slug: "engineering",
    location: "Bengaluru",
    work_mode: "on-site",
    employment_type: "Full-time",
    experience_range: "2-5 years",
    compensation_text: "",
    summary: "",
    responsibilities: [],
    requirements: [],
    nice_to_have: [],
    apply_mode: "email",
    apply_url: "",
    apply_email: "careers@meshdefend.ai",
    application_deadline: "2099-12-31",
    is_featured: true,
    status: "active",
    sort_order: 10,
    created_at: "2026-12-03T10:00:00.000Z",
    updated_at: "2026-12-03T10:00:00.000Z",
  };

  const expiredJob: Record<string, unknown> = {
    ...activeJob,
    id: "22222222-2222-4222-8222-222222222299",
    slug: "expired-role",
    title: "Expired Role",
    application_deadline: "2020-01-01",
  };

  const sampleMilestone: CompanyMilestoneRow = {
    id: "33333333-3333-4333-8333-333333333333",
    chapter_label: "Chapter 01",
    date_label: "January 2025",
    title: "MeshDefend is born",
    description: "Founded with a vision for agentic resilience.",
    is_highlight: true,
    is_published: true,
    sort_order: 20,
    created_at: "2026-12-03T10:00:00.000Z",
    updated_at: "2026-12-03T10:00:00.000Z",
  };

  const mockQuery: QueryFn = async (sql) => {
    recordedSql.push(sql);
    if (!missingColumnThrown && sql.includes("departments_seeded = true")) {
      missingColumnThrown = true;
      const err = new Error('column "departments_seeded" does not exist') as Error & { code: string };
      err.code = "42703";
      throw err;
    }
    if (sql.includes("UPDATE company_profile") && sql.includes("departments_seeded = true")) {
      return makeResult([{ id: "default" }] as unknown as never[]);
    }
    if (sql.includes("UPDATE company_profile") && sql.includes("jobs_seeded = true")) {
      return makeResult([{ id: "default" }] as unknown as never[]);
    }
    if (sql.includes("UPDATE company_profile") && sql.includes("milestones_seeded = true")) {
      return makeResult([{ id: "default" }] as unknown as never[]);
    }
    if (sql.includes("SELECT count(*)::int AS cnt FROM company_jobs")) {
      return makeResult([{ cnt: 0 }] as unknown as never[]);
    }
    if (sql.includes("SELECT count(*)::int AS cnt FROM company_milestones")) {
      return makeResult([{ cnt: 0 }] as unknown as never[]);
    }
    if (sql.includes("FROM company_profile")) {
      return makeResult([{ id: "default", ...DEFAULT_COMPANY_PROFILE }] as unknown as never[]);
    }
    if (sql.includes("FROM company_departments d")) {
      return makeResult(sampleDepartments as unknown as never[]);
    }
    if (sql.includes("FROM company_jobs j")) {
      return makeResult([activeJob, expiredJob] as unknown as never[]);
    }
    if (sql.includes("FROM company_milestones") && sql.includes("is_published = true")) {
      return makeResult([sampleMilestone] as unknown as never[]);
    }
    return makeResult([]);
  };

  const pub = await getPublicCompanyData(mockQuery);
  assert.equal(pub.status, 200);
  const body = pub.body as {
    ok: boolean;
    departments: Array<{ name: string; active_job_count: number }>;
    jobs: CompanyJobRow[];
    milestones: CompanyMilestoneRow[];
    profile: typeof DEFAULT_COMPANY_PROFILE;
  };
  assert.equal(body.ok, true);
  assert.deepEqual(
    body.departments.map((d) => d.name),
    ["Engineering", "Security"],
  );
  assert.equal(body.jobs.length, 1);
  assert.equal(body.jobs[0].slug, "ai-engineer");
  assert.equal(body.milestones.length, 1);
  assert.ok(recordedSql.some((s) => s.includes("CREATE TABLE IF NOT EXISTS company_departments")));
  assert.ok(recordedSql.some((s) => s.includes("INSERT INTO company_departments")));
  assert.ok(recordedSql.some((s) => s.includes("INSERT INTO company_jobs")));
  assert.ok(recordedSql.some((s) => s.includes("INSERT INTO company_milestones")));
  assert.ok(recordedSql.some((s) => s.includes("application_deadline >= CURRENT_DATE")));
});

test("department CRUD handles slug collision, rename propagation, delete protection, reassignment, and RBAC", async () => {
  resetCompanySeedCacheForTest();
  const queries: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];

  const mockDeptRow = (overrides: Partial<CompanyDepartmentRow> = {}) => ({
    id: SEC_DEPT_ID,
    name: "Security",
    slug: "security",
    description: "AppSec & Cloud Security",
    is_active: true,
    show_when_empty: false,
    sort_order: 30,
    active_job_count: 1,
    total_job_count: 2,
    created_at: "2026-12-03T10:00:00.000Z",
    updated_at: "2026-12-03T10:00:00.000Z",
    ...overrides,
  });

  // Unauthenticated list
  assert.equal((await listCompanyDepartments(null, async () => makeResult([]))).status, 401);
  // Preview/viewer cannot create
  assert.equal(
    (await createCompanyDepartment(previewUser, { name: "Security" }, async () => makeResult([]))).status,
    403,
  );
  assert.equal(
    (await createCompanyDepartment(viewerUser, { name: "Security" }, async () => makeResult([]))).status,
    403,
  );

  // Slug collision on auto-slug: "Engineering!" generates "engineering-2"
  let insertedDeptValues: readonly unknown[] | undefined;
  const createCollisionQuery: QueryFn = async (sql, values) => {
    queries.push({ sql, values });
    if (sql.includes("WHERE lower(trim(name)) = lower(trim($1))")) {
      return makeResult([]);
    }
    if (sql.includes("SELECT slug FROM company_departments")) {
      return makeResult([{ slug: "engineering" }] as unknown as never[]);
    }
    if (sql.includes("INSERT INTO company_departments")) {
      insertedDeptValues = values;
      return makeResult([
        mockDeptRow({ id: SEC_DEPT_ID, name: "Engineering!", slug: String(values?.[1]) }),
      ] as unknown as never[]);
    }
    return makeResult([]);
  };

  const createdDept = await createCompanyDepartment(
    memberUser,
    { name: "Engineering!", is_active: true, show_when_empty: true },
    createCollisionQuery,
  );
  assert.equal(createdDept.status, 201);
  assert.equal(insertedDeptValues?.[1], "engineering-2");
  assert.ok(
    queries.some(
      (q) => q.sql.includes("INSERT INTO audit_events") && q.values?.[1] === "company.department_created",
    ),
  );

  // Duplicate department name returns 409
  const dupDept = await createCompanyDepartment(
    memberUser,
    { name: "Engineering" },
    async (sql) => {
      if (sql.includes("WHERE lower(trim(name)) = lower(trim($1))")) {
        return makeResult([{ id: ENG_DEPT_ID }] as unknown as never[]);
      }
      return makeResult([]);
    },
  );
  assert.equal(dupDept.status, 409);

  // Rename department cascades department text onto linked company_jobs via CTE
  const renameQueries: string[] = [];
  const renameRes = await updateCompanyDepartment(
    memberUser,
    { id: SEC_DEPT_ID, name: "Product Security", show_when_empty: true },
    async (sql) => {
      renameQueries.push(sql);
      if (sql.includes("WHERE lower(trim(name)) = lower(trim($1)) AND id <> $2")) {
        return makeResult([]);
      }
      if (sql.includes("WITH updated_dept AS") && sql.includes("sync_jobs AS")) {
        return makeResult([
          mockDeptRow({ name: "Product Security", show_when_empty: true }),
        ] as unknown as never[]);
      }
      return makeResult([]);
    },
  );
  assert.equal(renameRes.status, 200);
  assert.equal((renameRes.body as { department: CompanyDepartmentRow }).department.name, "Product Security");
  assert.ok(renameQueries.some((s) => s.includes("UPDATE company_jobs") && s.includes("SET department = (SELECT name FROM updated_dept)")));

  // Delete RBAC + guard when jobs are attached (409) + reassignment delete (200)
  assert.equal(
    (await deleteCompanyDepartment(memberUser, SEC_DEPT_ID, undefined, async () => makeResult([]))).status,
    403,
  );
  assert.equal(
    (await deleteCompanyDepartment(adminUser, SEC_DEPT_ID, SEC_DEPT_ID, async () => makeResult([]))).status,
    400,
  );

  const guardedRes = await deleteCompanyDepartment(
    adminUser,
    SEC_DEPT_ID,
    undefined,
    async (sql) => {
      if (sql.includes("SELECT id, name FROM company_departments WHERE id = $1")) {
        return makeResult([{ id: SEC_DEPT_ID, name: "Product Security" }] as unknown as never[]);
      }
      if (sql.includes("SELECT count(*)::int AS cnt FROM company_jobs")) {
        return makeResult([{ cnt: 2 }] as unknown as never[]);
      }
      return makeResult([]);
    },
  );
  assert.equal(guardedRes.status, 409);
  assert.equal((guardedRes.body as { jobCount: number }).jobCount, 2);

  const reassignQueries: string[] = [];
  const reassignedRes = await deleteCompanyDepartment(
    adminUser,
    SEC_DEPT_ID,
    ENG_DEPT_ID,
    async (sql, values) => {
      reassignQueries.push(sql);
      if (sql.includes("SELECT id, name FROM company_departments WHERE id = $1")) {
        if (values?.[0] === SEC_DEPT_ID) {
          return makeResult([{ id: SEC_DEPT_ID, name: "Product Security" }] as unknown as never[]);
        }
        return makeResult([{ id: ENG_DEPT_ID, name: "Engineering" }] as unknown as never[]);
      }
      if (sql.includes("SELECT count(*)::int AS cnt FROM company_jobs")) {
        return makeResult([{ cnt: 2 }] as unknown as never[]);
      }
      if (sql.includes("WITH moved AS")) {
        return makeResult([
          { id: SEC_DEPT_ID, name: "Product Security", moved_count: 2 },
        ] as unknown as never[]);
      }
      return makeResult([]);
    },
  );
  assert.equal(reassignedRes.status, 200);
  assert.equal((reassignedRes.body as { reassignedJobCount: number }).reassignedJobCount, 2);
  assert.ok(reassignQueries.some((s) => s.includes("UPDATE company_jobs") && s.includes("DELETE FROM company_departments")));
});

test("create/update/delete jobs and profile enforce validation, safe URLs, slug collision, RBAC, and audit logging", async () => {
  resetCompanySeedCacheForTest();
  const jobId = "44444444-4444-4444-8444-444444444444";
  const queries: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];

  const createdJobRow: Record<string, unknown> = {
    id: jobId,
    slug: "principal-resilience-architect-2",
    title: "Principal Resilience Architect",
    department_id: ENG_DEPT_ID,
    department: "Engineering",
    department_slug: "engineering",
    location: "Bengaluru / Remote",
    work_mode: "hybrid",
    employment_type: "Full-time",
    experience_range: "6-10 years",
    compensation_text: "Competitive + equity",
    summary: "Design multi-cloud recovery workflows.",
    responsibilities: ["Lead Agent Mesh architecture"],
    requirements: ["Distributed systems experience"],
    nice_to_have: ["Cyber recovery domain knowledge"],
    apply_mode: "external_url",
    apply_url: "https://www.linkedin.com/company/meshdefend/jobs/",
    apply_email: "careers@meshdefend.ai",
    application_deadline: "2026-12-31",
    is_featured: true,
    status: "active",
    sort_order: 15,
    created_at: "2026-12-03T10:00:00.000Z",
    updated_at: "2026-12-03T10:00:00.000Z",
  };

  const mockQuery: QueryFn = async (sql, values) => {
    queries.push({ sql, values });
    if (sql.includes("FROM company_departments WHERE id = $1") || sql.includes("FROM company_departments")) {
      return makeResult([
        {
          id: ENG_DEPT_ID,
          name: "Engineering",
          slug: "engineering",
          description: "",
          is_active: true,
          show_when_empty: false,
          sort_order: 10,
          active_job_count: 1,
          total_job_count: 1,
        },
      ] as unknown as never[]);
    }
    if (sql.includes("SELECT slug FROM company_jobs")) {
      return makeResult([{ slug: "principal-resilience-architect" }] as unknown as never[]);
    }
    if (sql.includes("SELECT apply_mode, apply_url, apply_email FROM company_jobs")) {
      return makeResult([
        {
          apply_mode: "external_url",
          apply_url: "https://www.linkedin.com/company/meshdefend/jobs/",
          apply_email: "careers@meshdefend.ai",
        },
      ] as unknown as never[]);
    }
    if (sql.includes("UPDATE company_profile") && sql.includes("RETURNING")) {
      return makeResult([{ id: "default", ...DEFAULT_COMPANY_PROFILE }] as unknown as never[]);
    }
    if (sql.includes("INSERT INTO company_jobs")) {
      return makeResult([createdJobRow] as unknown as never[]);
    }
    if (sql.includes("WITH updated_job AS")) {
      return makeResult([{ ...createdJobRow, status: "paused" }] as unknown as never[]);
    }
    if (sql.includes("DELETE FROM company_jobs")) {
      return makeResult([{ id: jobId, title: createdJobRow.title }] as unknown as never[]);
    }
    if (sql.includes("FROM company_profile")) {
      return makeResult([{ id: "default", ...DEFAULT_COMPANY_PROFILE }] as unknown as never[]);
    }
    if (sql.includes("FROM company_jobs j")) {
      return makeResult([createdJobRow] as unknown as never[]);
    }
    return makeResult([]);
  };

  // Auth checks
  assert.equal((await getAdminCompanyData(null, mockQuery)).status, 401);
  assert.equal(
    (
      await createCompanyJob(
        previewUser,
        { title: "Job", department_id: ENG_DEPT_ID, location: "BLR", employment_type: "Full-time" },
        mockQuery,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await createCompanyJob(
        viewerUser,
        { title: "Job", department_id: ENG_DEPT_ID, location: "BLR", employment_type: "Full-time" },
        mockQuery,
      )
    ).status,
    403,
  );

  // Reject unsafe apply_url, missing external URL, invalid deadline, and bad work_mode
  assert.equal(
    (
      await createCompanyJob(
        memberUser,
        {
          title: "Security Engineer",
          department_id: ENG_DEPT_ID,
          location: "Remote",
          employment_type: "Full-time",
          apply_url: "javascript:alert(1)",
        },
        mockQuery,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await createCompanyJob(
        memberUser,
        {
          title: "Security Engineer",
          department_id: ENG_DEPT_ID,
          location: "Remote",
          employment_type: "Full-time",
          apply_mode: "external_url",
          apply_url: "",
        },
        mockQuery,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await createCompanyJob(
        memberUser,
        {
          title: "Security Engineer",
          department_id: ENG_DEPT_ID,
          location: "Remote",
          employment_type: "Full-time",
          application_deadline: "2026-02-30",
        },
        mockQuery,
      )
    ).status,
    400,
  );

  // Reject unknown department
  const missingDept = await createCompanyJob(
    memberUser,
    {
      title: "Security Engineer",
      department: "NonExistentDept",
      location: "Remote",
      employment_type: "Full-time",
    },
    async () => makeResult([]),
  );
  assert.equal(missingDept.status, 400);

  // Valid create with full v2 payload + auto-unique slug + audit
  const created = await createCompanyJob(
    memberUser,
    {
      title: "Principal Resilience Architect",
      department_id: ENG_DEPT_ID,
      location: "Bengaluru / Remote",
      work_mode: "hybrid",
      employment_type: "Full-time",
      experience_range: "6-10 years",
      compensation_text: "Competitive + equity",
      summary: "Design multi-cloud recovery workflows.",
      responsibilities: ["Lead Agent Mesh architecture"],
      requirements: ["Distributed systems experience"],
      nice_to_have: ["Cyber recovery domain knowledge"],
      apply_mode: "external_url",
      apply_url: "https://www.linkedin.com/company/meshdefend/jobs/",
      application_deadline: "2026-12-31",
      is_featured: true,
    },
    mockQuery,
  );
  assert.equal(created.status, 201);
  assert.equal((created.body as { job: CompanyJobRow }).job.slug, "principal-resilience-architect-2");
  assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));

  // Patch status only should NOT null out application_deadline in SQL parameters
  const patched = await updateCompanyJob(memberUser, { id: jobId, status: "paused" }, mockQuery);
  assert.equal(patched.status, 200);
  const patchQuery = queries.find((q) => q.sql.includes("WITH updated_job AS"));
  assert.ok(patchQuery && !patchQuery.sql.includes("application_deadline ="));

  // Switching to external_url when apply_url is empty must fail 400
  const badPatchMode = await updateCompanyJob(
    memberUser,
    { id: jobId, apply_mode: "external_url" },
    async (sql) => {
      if (sql.includes("SELECT apply_mode, apply_url, apply_email")) {
        return makeResult([{ apply_mode: "email", apply_url: "", apply_email: "careers@meshdefend.ai" }] as unknown as never[]);
      }
      return makeResult([]);
    },
  );
  assert.equal(badPatchMode.status, 400);

  // Profile safe URL check
  const profBadUrl = await updateCompanyProfile(
    adminUser,
    { linkedin_jobs_url: "data:text/html,evil" },
    mockQuery,
  );
  assert.equal(profBadUrl.status, 400);

  // Admin summary check
  const adminData = await getAdminCompanyData(adminUser, mockQuery);
  assert.equal(adminData.status, 200);
  assert.equal(
    (adminData.body as { summary: { activeDepartments: number } }).summary.activeDepartments,
    1,
  );

  // Member cannot delete, admin can delete
  assert.equal((await deleteCompanyJob(memberUser, jobId, mockQuery)).status, 403);
  assert.equal((await deleteCompanyJob(adminUser, "not-a-uuid", mockQuery)).status, 400);
  assert.equal((await deleteCompanyJob(adminUser, jobId, mockQuery)).status, 200);

  // Milestone create check
  const milestoneRes = await createCompanyMilestone(
    memberUser,
    {
      chapter_label: "Chapter 06",
      date_label: "Late 2026",
      title: "Global Enterprise Rollout",
      description: "Expanding ResOC across global multi-cloud estates.",
    },
    async () => makeResult([{ id: "55555555-5555-4555-8555-555555555555" }] as unknown as never[]),
  );
  assert.equal(milestoneRes.status, 201);
});

test("slugifyCompanyValue normalizes punctuation and accents cleanly", () => {
  assert.equal(
    slugifyCompanyValue("Sales Development Representative – USA Market"),
    "sales-development-representative-usa-market",
  );
  assert.equal(slugifyCompanyValue("Go-To-Market & Partnerships!"), "go-to-market-partnerships");
  assert.equal(slugifyCompanyValue("!!!", "fallback"), "fallback");
});
