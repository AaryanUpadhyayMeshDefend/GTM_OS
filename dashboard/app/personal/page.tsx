import { PersonalHub } from "@/components/personal-hub";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function PersonalPage() {
  await requireUser();
  return <PersonalHub />;
}
