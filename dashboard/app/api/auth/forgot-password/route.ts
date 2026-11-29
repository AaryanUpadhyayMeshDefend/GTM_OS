import { NextResponse } from "next/server";
import { z } from "zod";
import { createPasswordResetOtp } from "@/lib/team-auth";

const schema = z.object({
  email: z.string().trim().email("Enter your work email.").max(254),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Enter a valid email." },
      { status: 400 },
    );
  }
  try {
    const out = await createPasswordResetOtp(parsed.data.email);
    return NextResponse.json({
      ok: true,
      mode: out.mode,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not send reset code.";
    const status = /Too many/i.test(msg) ? 429 : /not configured/i.test(msg) ? 503 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
