import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  deleteWebsiteBlog,
  listAdminWebsiteBlogs,
  upsertWebsiteBlog,
} from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await listAdminWebsiteBlogs(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[website/blogs] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load website blogs." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await upsertWebsiteBlog(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/blogs] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to save website blog." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  return POST(request);
}

export async function DELETE(request: Request) {
  const user = await getShellUser();
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  try {
    const out = await deleteWebsiteBlog(user, id, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/blogs] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete website blog." }, { status: 500 });
  }
}
