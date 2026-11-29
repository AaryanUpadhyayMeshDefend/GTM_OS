import { NextResponse } from "next/server";
import { z } from "zod";
import { resetPasswordWithOtp } from "@/lib/team-auth";

const schema = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit reset code."),
  newPassword: z.string().min(10, "New password must be at least 10 characters.").max(128),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid password reset details." },
      { status: 400 },
    );
  }
  try {
    await resetPasswordWithOtp(parsed.data);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not reset password.";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
