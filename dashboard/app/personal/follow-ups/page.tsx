import { PersonalFollowUpsClient } from "@/components/personal-follow-ups-client";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function PersonalFollowUpsPage() {
  await requireUser();
  return <PersonalFollowUpsClient />;
}
