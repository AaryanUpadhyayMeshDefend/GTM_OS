import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import { getAdminCompanyData, updateCompanyProfile } from "@/lib/company";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await getAdminCompanyData(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[company] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to load company management data." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await updateCompanyProfile(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[company] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to save company profile settings." },
      { status: 500 },
    );
  }
}
