import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function FounderHubRoute() {
  redirect("/social-intelligence/create-post");
}
