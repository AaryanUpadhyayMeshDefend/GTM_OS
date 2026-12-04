import { PersonalNotesClient } from "@/components/personal-notes-client";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function PersonalNotesPage() {
  await requireUser();
  return <PersonalNotesClient />;
}
