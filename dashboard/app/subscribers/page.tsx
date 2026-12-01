import { requireUser } from "@/lib/authz";
import { canUserDeleteSubscribers, canUserEditSubscribers } from "@/lib/newsletter";
import { NewsletterSubscribersClient } from "@/components/newsletter-subscribers-client";

export const dynamic = "force-dynamic";

export default async function SubscribersPage() {
  const user = await requireUser();
  return (
    <NewsletterSubscribersClient
      initialCanEdit={canUserEditSubscribers(user)}
      initialCanDelete={canUserDeleteSubscribers(user)}
      isPreview={Boolean(user.preview)}
    />
  );
}
