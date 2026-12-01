import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  listNewsletterSubscribers,
  removeNewsletterSubscriber,
  updateNewsletterSubscriberStatus,
} from "@/lib/newsletter";

export async function GET(request: Request) {
  const user = await getShellUser();
  const url = new URL(request.url);
  try {
    const out = await listNewsletterSubscribers(
      user,
      {
        search: url.searchParams.get("q") ?? undefined,
        status: url.searchParams.get("status") ?? undefined,
        format: url.searchParams.get("format") ?? undefined,
      },
      query,
    );
    if (out.csv !== undefined) {
      const stamp = new Date().toISOString().slice(0, 10);
      return new NextResponse(out.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="wtr-newsletter-subscribers-${stamp}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(out.body, {
      status: out.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[newsletter/subscribers] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to load newsletter subscribers." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const user = await getShellUser();
  const body = await request.json().catch(() => null);
  try {
    const out = await updateNewsletterSubscriberStatus(user, body, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[newsletter/subscribers] PATCH failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to update subscriber status." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  const user = await getShellUser();
  const url = new URL(request.url);
  const queryId = url.searchParams.get("id");
  const body = queryId ? null : await request.json().catch(() => null);
  const candidateId =
    queryId ??
    (body && typeof body === "object" && "id" in body ? (body as { id?: unknown }).id : undefined);

  try {
    const out = await removeNewsletterSubscriber(user, candidateId, query);
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[newsletter/subscribers] DELETE failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Failed to delete subscriber." },
      { status: 500 },
    );
  }
}
