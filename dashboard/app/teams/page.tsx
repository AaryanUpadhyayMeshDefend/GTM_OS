import { TeamsHub } from "@/components/teams-hub";
import { hasRole, requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function TeamsPage() {
  const user = await requireUser();
  return <TeamsHub isAdmin={hasRole(user, "admin")} />;
}
