import { hasRole, requireUser } from "@/lib/authz";
import { HiringRadarClient } from "@/components/hiring-radar-client";

export const dynamic = "force-dynamic";

export default async function HiringRadarPage() {
  const user = await requireUser();
  return (
    <HiringRadarClient
      canEdit={!Boolean(user.preview) && !user.roles.every((r) => r === "viewer")}
      canDelete={!Boolean(user.preview) && (hasRole(user, "admin") || hasRole(user, "approver"))}
      isPreview={Boolean(user.preview)}
    />
  );
}
