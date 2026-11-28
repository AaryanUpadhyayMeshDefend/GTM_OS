import { CreatePostStudio } from "@/components/create-post-studio";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function CreatePostStudioRoute({ searchParams }: { searchParams: Promise<{ view?: string | string[]; mode?:string }> }) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const viewKey = params.view === "voice" ? "voice" : "studio";
  return <CreatePostStudio key={viewKey} user={user} initialView={viewKey} />;
}
