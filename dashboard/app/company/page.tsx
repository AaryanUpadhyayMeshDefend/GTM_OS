import { requireUser } from "@/lib/authz";
import { canUserDeleteCompany, canUserEditCompany } from "@/lib/company";
import { CompanyManagerClient } from "@/components/company-manager-client";

export const dynamic = "force-dynamic";

export default async function CompanyPage() {
  const user = await requireUser();
  return (
    <CompanyManagerClient
      initialCanEdit={canUserEditCompany(user)}
      initialCanDelete={canUserDeleteCompany(user)}
      isPreview={Boolean(user.preview)}
    />
  );
}
