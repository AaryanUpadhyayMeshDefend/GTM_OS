import { NextResponse } from "next/server";
import { getShellUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getShellUser();
  return NextResponse.json({ user }, { headers: { "Cache-Control": "no-store" } });
}
