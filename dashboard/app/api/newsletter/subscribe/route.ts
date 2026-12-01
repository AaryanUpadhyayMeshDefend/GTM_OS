import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { buildNewsletterCorsHeaders, processNewsletterSubscribe } from "@/lib/newsletter";

async function readSubscribeBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data")) {
    try {
      const form = await request.formData();
      const out: Record<string, unknown> = {};
      for (const [k, v] of form.entries()) {
        if (typeof v === "string") out[k] = v;
      }
      return out;
    } catch {
      return null;
    }
  }
  const parsed = await request.json().catch(() => null);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

export async function OPTIONS(request: Request) {
  const headers = buildNewsletterCorsHeaders(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers });
}

export async function POST(request: Request) {
  const headers = buildNewsletterCorsHeaders(request.headers.get("origin"));
  const rawBody = await readSubscribeBody(request);
  try {
    const out = await processNewsletterSubscribe(
      rawBody,
      {
        referer: request.headers.get("referer"),
        userAgent: request.headers.get("user-agent"),
      },
      query,
    );
    return NextResponse.json(out.body, { status: out.status, headers });
  } catch (err) {
    console.error("[newsletter/subscribe] Failed to store subscriber:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Unable to process subscription right now. Please try again shortly." },
      { status: 500, headers },
    );
  }
}
