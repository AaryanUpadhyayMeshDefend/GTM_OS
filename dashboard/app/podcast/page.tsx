import { requireUser } from "@/lib/authz";
import { canUserDeleteCompany, canUserEditCompany } from "@/lib/company";
import { PodcastStudioClient } from "@/components/podcast-studio-client";

export const dynamic = "force-dynamic";

export default async function PodcastPage() {
  const user = await requireUser();
  const canEdit = canUserEditCompany(user);
  const canDelete = canUserDeleteCompany(user);

  return (
    <PodcastStudioClient
      initialCanEdit={canEdit}
      initialCanDelete={canDelete}
    />
  );
}
