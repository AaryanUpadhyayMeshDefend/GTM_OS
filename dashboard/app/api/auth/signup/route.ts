import { NextResponse } from "next/server";
import { z } from "zod";
import { createSignupOtp, WORKSPACE_DEPARTMENTS } from "@/lib/team-auth";

const signupSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name.").max(120),
  email: z.string().trim().email("Enter a valid work email.").max(254),
  department: z.enum(WORKSPACE_DEPARTMENTS).default("GTM / Sales"),
  password: z.string().min(10, "Password must be at least 10 characters.").max(128),
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid sign-up details." },
      { status: 400 },
    );
  }
  try {
    const out = await createSignupOtp(parsed.data);
    return NextResponse.json({
      ok: true,
      mode: out.mode,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not send verification code.";
    const status = /Too many/i.test(msg) ? 429 : /not configured/i.test(msg) ? 503 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
