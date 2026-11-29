import { requireUser } from "@/lib/authz";
import { TeamCollectionsClient } from "@/components/team-collections-client";

export const dynamic = "force-dynamic";

export default async function TeamCollectionsPage() {
  await requireUser();
  return <TeamCollectionsClient />;
}
