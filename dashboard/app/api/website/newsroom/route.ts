import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  deleteWebsiteNewsroomItem,
  listAdminWebsiteNewsroomItems,
  upsertWebsiteNewsroomItem,
} from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await listAdminWebsiteNewsroomItems(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[website/newsroom] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load newsroom items." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await upsertWebsiteNewsroomItem(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/newsroom] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to save newsroom item." }, { status: 500 });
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
    const out = await deleteWebsiteNewsroomItem(user, id, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/newsroom] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete newsroom item." }, { status: 500 });
  }
}
