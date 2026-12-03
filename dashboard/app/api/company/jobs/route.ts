import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import { createCompanyJob, deleteCompanyJob, updateCompanyJob } from "@/lib/company";

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await createCompanyJob(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/jobs] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to create open position." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await updateCompanyJob(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/jobs] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to update open position." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getShellUser();
  const url = new URL(request.url);
  const queryId = url.searchParams.get("id");
  const body = queryId ? null : await request.json().catch(() => null);
  const candidateId =
    queryId ??
    (body && typeof body === "object" && "id" in body ? (body as { id?: unknown }).id : undefined);

  try {
    const out = await deleteCompanyJob(user, candidateId, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/jobs] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete open position." }, { status: 500 });
  }
}
