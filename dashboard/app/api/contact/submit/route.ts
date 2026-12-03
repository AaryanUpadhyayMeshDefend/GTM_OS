import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { buildContactCorsHeaders, processContactSubmit } from "@/lib/contact";

export const dynamic = "force-dynamic";

async function readContactBody(request: Request): Promise<Record<string, unknown> | null> {
  const parsed = await request.json().catch(() => null);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

export async function OPTIONS(request: Request) {
  const headers = buildContactCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers });
}

export async function POST(request: Request) {
  const headers = buildContactCorsHeaders(request.headers.get("origin"));
  const rawBody = await readContactBody(request);
  try {
    const out = await processContactSubmit(
      rawBody,
      {
        referer: request.headers.get("referer"),
        userAgent: request.headers.get("user-agent"),
      },
      query,
    );
    return NextResponse.json(out.body, { status: out.status, headers });
  } catch (err) {
    console.error("[contact/submit] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Unable to process your inquiry right now. Please email hello@meshdefend.ai." },
      { status: 500, headers },
    );
  }
}
