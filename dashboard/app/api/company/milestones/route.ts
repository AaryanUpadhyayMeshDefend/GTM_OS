import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  createCompanyMilestone,
  deleteCompanyMilestone,
  updateCompanyMilestone,
} from "@/lib/company";

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await createCompanyMilestone(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/milestones] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to create story chapter." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await updateCompanyMilestone(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/milestones] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to update story chapter." }, { status: 500 });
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
    const out = await deleteCompanyMilestone(user, candidateId, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company/milestones] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete story chapter." }, { status: 500 });
  }
}
