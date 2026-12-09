import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  getAdminWebsiteLayoutState,
  publishWebsiteLayout,
  saveWebsiteDraftLayout,
} from "@/lib/website-cms";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  try {
    const out = await getAdminWebsiteLayoutState(user, query);
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[website/layout] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load website layout settings." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = (await request.json().catch(() => null)) as { config?: unknown } | null;
  try {
    const out = await saveWebsiteDraftLayout(user, body?.config ?? body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/layout] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to save draft layout." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  const body = (await request.json().catch(() => null)) as {
    note?: string;
    config?: unknown;
    rollbackRevisionId?: string;
  } | null;
  try {
    const out = await publishWebsiteLayout(
      user,
      {
        note: typeof body?.note === "string" ? body.note : undefined,
        config: body?.config,
        rollbackRevisionId:
          typeof body?.rollbackRevisionId === "string" ? body.rollbackRevisionId : undefined,
      },
      query,
    );
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/layout] POST publish failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to publish website layout." }, { status: 500 });
  }
}
