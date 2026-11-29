import { NextResponse } from "next/server";
import { z } from "zod";
import { verifySignupOtp } from "@/lib/team-auth";

const verifySchema = z.object({
  email: z.string().trim().email("Valid email required.").max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = verifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid verification input." },
      { status: 400 },
    );
  }
  try {
    const user = await verifySignupOtp(parsed.data);
    return NextResponse.json({ ok: true, user });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Verification failed.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
