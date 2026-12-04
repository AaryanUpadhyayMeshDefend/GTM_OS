import { hasRole, requireUser } from "@/lib/authz";
import { TeamCollectionsClient } from "@/components/team-collections-client";

export const dynamic = "force-dynamic";

export default async function TeamCollectionsPage() {
  const user = await requireUser();
  return <TeamCollectionsClient isAdmin={hasRole(user, "admin")} />;
}
