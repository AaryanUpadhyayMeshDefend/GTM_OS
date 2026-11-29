import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/authz";
import { query } from "@/lib/db";
import { hashPassword, verifyPasswordHash, WORKSPACE_DEPARTMENTS } from "@/lib/team-auth";

const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  department: z.enum(WORKSPACE_DEPARTMENTS).optional(),
  currentPassword: z.string().max(128).optional(),
  newPassword: z.string().min(10).max(128).optional(),
}).strict();

export async function PATCH(request: Request) {
  const user = await requireUser();
  if (user.preview) {
    return NextResponse.json({ error: "Sign in with a workspace account to edit your profile." }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid profile update." },
      { status: 400 },
    );
  }

  const { displayName, department, currentPassword, newPassword } = parsed.data;
  const sets: string[] = ["updated_at = now()"];
  const params: unknown[] = [user.oid];

  if (displayName !== undefined) {
    params.push(displayName);
    sets.push(`display_name = $${params.length}`);
  }
  if (department !== undefined) {
    params.push(department);
    sets.push(`department = $${params.length}`);
  }
  if (newPassword !== undefined) {
    const existing = await query<{ password_hash: string | null }>(
      "SELECT password_hash FROM app_users WHERE entra_oid = $1 LIMIT 1",
      [user.oid],
    );
    const storedHash = existing.rows[0]?.password_hash;
    if (storedHash) {
      if (!currentPassword || !verifyPasswordHash(currentPassword, storedHash)) {
        return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
      }
    }
    params.push(hashPassword(newPassword));
    sets.push(`password_hash = $${params.length}`);
  }

  const res = await query<{ display_name: string; email: string; department: string }>(
    `UPDATE app_users
        SET ${sets.join(", ")}
      WHERE entra_oid = $1
      RETURNING display_name, email, department`,
    params,
  );
  const row = res.rows[0];
  if (!row) {
    return NextResponse.json({ error: "User record not found." }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    user: {
      oid: user.oid,
      name: row.display_name,
      email: row.email,
      department: row.department,
      roles: user.roles,
    },
  });
}
