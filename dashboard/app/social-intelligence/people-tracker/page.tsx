import { PeopleTrackerPage } from "@/components/people-tracker-page";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function SocialPeopleTrackerRoute() {
  const user = await requireUser();
  return <PeopleTrackerPage user={user} />;
}
