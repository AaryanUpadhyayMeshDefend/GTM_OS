import { redirect } from "next/navigation";

export default async function RemovedDraftStudioRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const rawRef = params.ref;
  const refValue = Array.isArray(rawRef) ? rawRef[0] : rawRef;

  if (typeof refValue === "string" && refValue.trim().length > 0) {
    redirect(`/blog-intelligence/create-blog?ref=${encodeURIComponent(refValue)}`);
  }

  redirect("/create-publish");
}
