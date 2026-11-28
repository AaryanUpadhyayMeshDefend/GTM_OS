import { requireUser } from "@/lib/authz";
import { CyberIncidentsClient } from "@/components/cyber-incidents-client";

export const dynamic = "force-dynamic";

export default async function CyberIncidentsPage() {
  await requireUser();
  return <CyberIncidentsClient />;
}
