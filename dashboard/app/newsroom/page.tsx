import { requireUser } from "@/lib/authz";
import { canUserDeleteCompany, canUserEditCompany } from "@/lib/company";
import { NewsroomStudioClient } from "@/components/newsroom-studio-client";

export const dynamic = "force-dynamic";

export default async function NewsroomPage() {
  const user = await requireUser();
  const canEdit = canUserEditCompany(user);
  const canDelete = canUserDeleteCompany(user);

  return (
    <NewsroomStudioClient
      initialCanEdit={canEdit}
      initialCanDelete={canDelete}
    />
  );
}
