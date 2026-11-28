import { LinkedInTools } from "@/components/linkedin-tools";
import { requireUser } from "@/lib/authz";
export const dynamic="force-dynamic";
export default async function LinkedInToolsPage() {
  await requireUser();
  return <LinkedInTools />;
}
