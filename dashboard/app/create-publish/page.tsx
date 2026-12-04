import { CreatePublishHub } from "@/components/create-publish-hub";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function CreatePublishPage() {
  await requireUser();
  return <CreatePublishHub />;
}
