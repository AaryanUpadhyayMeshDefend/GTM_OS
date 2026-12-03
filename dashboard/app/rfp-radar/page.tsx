import { hasRole, requireUser } from "@/lib/authz";
import { RfpRadarClient } from "@/components/rfp-radar-client";

export const dynamic = "force-dynamic";

export default async function RfpRadarPage() {
  const user = await requireUser();
  return (
    <RfpRadarClient
      canEdit={!Boolean(user.preview) && !user.roles.every((r) => r === "viewer")}
      canDelete={!Boolean(user.preview) && (hasRole(user, "admin") || hasRole(user, "approver"))}
      isPreview={Boolean(user.preview)}
    />
  );
}
