"use client";

import { useEffect } from "react";
import { useAppShell } from "@/components/app-shell";
import { SocialIntelligencePage } from "@/components/social-intelligence-page";
import type { CurrentUser } from "@/lib/types";

export function DashboardShell({ user }: { user: CurrentUser }) {
  const { setUser } = useAppShell();
  useEffect(() => setUser(user), [setUser, user]);
  return <SocialIntelligencePage />;
}
