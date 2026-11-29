import { requireUser } from "@/lib/authz";
import { TeamActivityClient } from "@/components/team-activity-client";

export const dynamic = "force-dynamic";

export default async function TeamActivityPage() {
  await requireUser();
  return <TeamActivityClient />;
}
