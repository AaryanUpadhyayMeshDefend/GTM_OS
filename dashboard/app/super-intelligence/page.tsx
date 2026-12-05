import { requireUser } from "@/lib/authz";
import { SuperIntelligenceConsole } from "@/components/super-intelligence-client";

export const dynamic = "force-dynamic";

export default async function SuperIntelligencePage() {
  const user = await requireUser();
  return <SuperIntelligenceConsole mode="page" initialUserName={user.name} />;
}
