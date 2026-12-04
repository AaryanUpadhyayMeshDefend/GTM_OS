import { MeshDefendLoader } from "@/components/meshdefend-loader";

export default function DashboardLoading() {
  return (
    <div
      className="flex min-h-[calc(100vh-4rem)] w-full items-center justify-center bg-[#F9FAFB] px-4 dark:bg-[#09090B]"
      aria-busy="true"
      aria-label="Loading view"
    >
      <MeshDefendLoader label="Loading workspace..." />
    </div>
  );
}
