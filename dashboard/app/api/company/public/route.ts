import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { buildCompanyPublicCorsHeaders, getPublicCompanyData } from "@/lib/company";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: Request) {
  const headers = buildCompanyPublicCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers });
}

export async function GET(request: Request) {
  const headers = {
    ...buildCompanyPublicCorsHeaders(request.headers.get("origin")),
    "Cache-Control": "no-store",
  };
  try {
    const out = await getPublicCompanyData(query);
    return NextResponse.json(out.body, { status: out.status, headers });
  } catch (err) {
    console.error("[company/public] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to load company data." },
      { status: 500, headers },
    );
  }
}
