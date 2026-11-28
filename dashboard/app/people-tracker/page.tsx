import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default function PeopleTrackerRoute() {
  redirect("/social-intelligence/people-tracker");
}
