import type { ReactNode } from "react";
import { requireUser } from "@/lib/authz";

export const dynamic = "force-dynamic";

export default async function BlogIntelligenceLayout({ children }: { children: ReactNode }) {
  await requireUser();
  return <>{children}</>;
}
