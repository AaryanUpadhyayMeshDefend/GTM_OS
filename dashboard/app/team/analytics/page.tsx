import { hasRole, requireUser } from "@/lib/authz";
import { TeamAnalyticsClient } from "@/components/team-analytics-client";

export const dynamic = "force-dynamic";

export default async function TeamAnalyticsPage() {
  const user = await requireUser();
  return <TeamAnalyticsClient isAdmin={hasRole(user, "admin")} />;
}
