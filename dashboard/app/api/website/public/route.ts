import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { buildWebsitePublicCorsHeaders, getPublicWebsiteData } from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function OPTIONS(request: Request) {
  const headers = buildWebsitePublicCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers });
}

export async function GET(request: Request) {
  const headers = {
    ...buildWebsitePublicCorsHeaders(request.headers.get("origin")),
    "Cache-Control": "no-store",
  };
  try {
    const url = new URL(request.url);
    const includeContent = url.searchParams.get("includeContent") !== "false";
    const previewToken = url.searchParams.get("preview");
    const slug = url.searchParams.get("slug");
    const out = await getPublicWebsiteData(query, {
      includeContent,
      previewToken,
      slug,
    });
    return NextResponse.json(out.body, { status: out.status, headers });
  } catch (err) {
    console.error("[website/public] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to load website CMS data." },
      { status: 500, headers },
    );
  }
}
