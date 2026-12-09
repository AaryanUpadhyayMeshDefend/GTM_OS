import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { fetchYoutubeMetadata, requireWebsiteCmsAccess } from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await getShellUser();
  const denied = requireWebsiteCmsAccess(user, "read");
  if (denied) return NextResponse.json(denied.body, { status: denied.status });

  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const rawUrl = typeof body?.url === "string" ? body.url : "";
  const out = await fetchYoutubeMetadata(rawUrl);
  return NextResponse.json(out.body, { status: out.status });
}
