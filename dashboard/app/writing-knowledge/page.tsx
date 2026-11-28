import { KnowledgeBrainStudio } from "@/components/knowledge-brain-studio";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function WritingKnowledgePage() {
  await requireUser();
  return <KnowledgeBrainStudio />;
}
