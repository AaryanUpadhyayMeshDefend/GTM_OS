import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";
import { query } from "@/lib/db";
import {
  buildWebsitePublicCorsHeaders,
  getWebsiteMediaAsset,
  storeWebsiteMediaAsset,
} from "@/lib/website-cms";

export const dynamic = "force-dynamic";

function resolveMediaOrigin(request: Request): string {
  const authUrl = process.env.AUTH_URL?.trim();
  try {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname && reqUrl.hostname !== "localhost" && reqUrl.hostname !== "127.0.0.1") {
      return reqUrl.origin;
    }
    if (authUrl) return new URL(authUrl).origin;
    return reqUrl.origin;
  } catch {
    return authUrl?.replace(/\/+$/, "") || "";
  }
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: buildWebsitePublicCorsHeaders(request.headers.get("origin")),
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  try {
    const asset = await getWebsiteMediaAsset(id, query);
    if (asset.status !== 200 || !asset.data || !asset.contentType) {
      return NextResponse.json({ error: asset.error || "Media not found." }, { status: asset.status });
    }
    return new NextResponse(new Uint8Array(asset.data), {
      status: 200,
      headers: {
        "Content-Type": asset.contentType,
        "Content-Length": String(asset.data.length),
        "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
        "Cross-Origin-Resource-Policy": "cross-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("[website/media] GET failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to load media asset." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getShellUser();
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Attach an image file in the 'file' field." }, { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const out = await storeWebsiteMediaAsset(
      user,
      {
        filename: file.name || "upload.png",
        contentType: file.type || "image/png",
        bytes,
        publicOrigin: resolveMediaOrigin(request),
      },
      query,
    );
    return NextResponse.json(out.body, { status: out.status });
  } catch (err) {
    console.error("[website/media] POST failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Failed to upload media asset." }, { status: 500 });
  }
}
