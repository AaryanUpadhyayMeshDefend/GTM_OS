import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  createCompanyDepartment,
  deleteCompanyDepartment,
  listCompanyDepartments,
  updateCompanyDepartment,
} from "@/lib/company";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await listCompanyDepartments(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[company/departments] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to load departments." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await createCompanyDepartment(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/departments] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to create department." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await updateCompanyDepartment(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/departments] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to update department." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const user = await getShellUser();
  const url = new URL(request.url);
  const queryId = url.searchParams.get("id");
  const queryReassign = url.searchParams.get("reassignToDepartmentId");
  const body = await request.json().catch(() => null);

  const candidateId =
    queryId ??
    (body && typeof body === "object" && "id" in body ? (body as { id?: unknown }).id : undefined);
  const reassignToDepartmentId =
    queryReassign ??
    (body && typeof body === "object" && "reassignToDepartmentId" in body
      ? (body as { reassignToDepartmentId?: unknown }).reassignToDepartmentId
      : undefined);

  try {
    const out = await deleteCompanyDepartment(user, candidateId, reassignToDepartmentId, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/departments] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to delete department." },
      { status: 500 },
    );
  }
}
