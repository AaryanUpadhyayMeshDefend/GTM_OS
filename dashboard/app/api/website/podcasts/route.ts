import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  deleteWebsitePodcast,
  listAdminWebsitePodcasts,
  upsertWebsitePodcast,
} from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await listAdminWebsitePodcasts(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[website/podcasts] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load podcasts." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await upsertWebsitePodcast(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/podcasts] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to save podcast episode." }, { status: 500 });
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
    const out = await deleteWebsitePodcast(user, id, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/podcasts] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to delete podcast episode." }, { status: 500 });
  }
}
