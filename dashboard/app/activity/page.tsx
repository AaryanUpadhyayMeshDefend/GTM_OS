import { hasRole, requireUser } from "@/lib/authz";
import { TeamActivityClient } from "@/components/team-activity-client";

export const dynamic = "force-dynamic";

export default async function TeamActivityPage() {
  const user = await requireUser();
  return <TeamActivityClient isAdmin={hasRole(user, "admin")} />;
}
