import { requireRole, requireUser } from "@/lib/authz";
import { TeamAdminClient } from "@/components/team-admin-client";

export const dynamic = "force-dynamic";

export default async function TeamAdminPage() {
  const user = await requireUser();
  requireRole(user, "admin");
  return <TeamAdminClient currentOid={user.oid} />;
}
