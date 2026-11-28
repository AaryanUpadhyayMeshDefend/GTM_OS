import { DashboardShell } from "@/components/dashboard-shell";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function SocialIntelligenceRoute() {
  const user = await requireUser();
  return <DashboardShell user={user} />;
}
