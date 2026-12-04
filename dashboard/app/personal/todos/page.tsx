import { PersonalTodosClient } from "@/components/personal-todos-client";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function PersonalTodosPage() {
  await requireUser();
  return <PersonalTodosClient />;
}
