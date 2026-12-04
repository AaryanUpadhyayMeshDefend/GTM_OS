import { redirect } from "next/navigation";
import {
  auth,
  isCredentialsWorkspaceConfigured,
  isDevLoginConfigured,
  isEntraConfigured,
} from "@/auth";
import { LoginButton } from "@/components/login-button";
import { DevLoginForm } from "@/components/dev-login-form";
import { ThemeToggle } from "@/components/theme-provider";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  const params = searchParams ? await searchParams : undefined;
  const errorCode = params?.error;

  if (!errorCode) {
    const session = await auth().catch(() => null);
    if (session?.user?.id) {
      redirect("/");
    }
  }

  const databaseConfigured = Boolean(process.env.DATABASE_URL);
  const devLoginConfigured = isDevLoginConfigured && databaseConfigured;
  const credentialsReady = (devLoginConfigured || isCredentialsWorkspaceConfigured) && databaseConfigured;
  const entraConfigured = isEntraConfigured && databaseConfigured;

  const accessError =
    errorCode === "access"
      ? "Only verified @meshdefend.ai or admin-allowlisted accounts can join this workspace."
      : errorCode === "db"
        ? "Temporary database connection limit reached. Please retry in a moment."
        : errorCode === "session"
          ? "Your workspace session expired or needs to be refreshed. Please sign in again."
          : errorCode === "setup"
            ? databaseConfigured
              ? "Temporary database connection issue. Please try signing in again."
              : "Database connection is required to verify workspace access."
            : "";

  return (
    <main className="grid min-h-screen grid-cols-1 bg-white text-neutral-950 dark:bg-[#0B0B0E] dark:text-zinc-100 lg:grid-cols-12">
      {/* Left Clean White / Dark Form Surface */}
      <section className="relative flex flex-col justify-center bg-white px-6 py-10 dark:bg-[#0B0B0E] sm:px-12 lg:col-span-5 lg:px-14">
        <div className="absolute right-5 top-5">
          <ThemeToggle compact />
        </div>
        <div className="mx-auto w-full max-w-[360px]">
          <div className="login-reveal-1 flex items-center gap-3">
            <img
              src="/meshdefend-logo.png"
              alt="MeshDefend"
              className="size-10 shrink-0 scale-125 object-contain"
            />
            <span className="text-lg font-bold tracking-tight text-neutral-950 dark:text-zinc-100">
              MeshDefend GTM OS
            </span>
          </div>

          {accessError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3.5 py-2.5 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300"
            >
              <p>{accessError}</p>
              {databaseConfigured && (errorCode === "db" || errorCode === "setup") && (
                <a
                  href="/"
                  className="mt-1.5 inline-block font-semibold text-neutral-950 underline underline-offset-2 hover:text-[#ea580c] dark:text-zinc-100"
                >
                  Retry dashboard →
                </a>
              )}
            </div>
          )}

          <div className="login-reveal-3 mt-6 space-y-4">
            {credentialsReady ? (
              <>
                <DevLoginForm />
                {entraConfigured && (
                  <>
                    <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-neutral-400 dark:text-zinc-500">
                      <span className="h-px flex-1 bg-neutral-200 dark:bg-zinc-800" />
                      <span>or</span>
                      <span className="h-px flex-1 bg-neutral-200 dark:bg-zinc-800" />
                    </div>
                    <LoginButton />
                  </>
                )}
              </>
            ) : entraConfigured ? (
              <LoginButton />
            ) : (
              <div className="rounded-xl border border-[#f97316]/35 bg-[#fff7ed] p-3.5 text-xs text-[#9a3412] dark:border-[#f97316]/30 dark:bg-[#f97316]/12 dark:text-orange-300">
                Sign-in is not configured in environment variables.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right Pure Black Minimal Brand Canvas */}
      <aside className="relative hidden items-center justify-center overflow-hidden bg-[#08080a] lg:col-span-7 lg:flex">
        {/* Subtle Architectural Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.04)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(circle_at_center,black_25%,transparent_78%)]"
        />

        {/* Soft Breathing Orange Aura */}
        <div
          aria-hidden="true"
          className="login-orb-1 pointer-events-none absolute size-[420px] rounded-full bg-radial from-[#f2562d]/22 via-[#f2562d]/6 to-transparent blur-3xl"
        />

        {/* Crisp Architectural Diagonal Hairlines (matching emblem geometry) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-[140%] w-px -translate-x-28 rotate-[35deg] bg-linear-to-b from-transparent via-white/10 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-[140%] w-px translate-x-28 rotate-[35deg] bg-linear-to-b from-transparent via-[#f2562d]/25 to-transparent"
        />

        {/* Pure Transparent Orange MeshDefend Emblem (no white background box) */}
        <div className="login-reveal-2 relative z-10 flex flex-col items-center justify-center gap-5 p-8 text-center">
          <img
            src="/meshdefend-logo.png"
            alt="MeshDefend"
            className="size-48 select-none object-contain drop-shadow-[0_0_48px_rgba(242,86,45,0.38)]"
          />
          <span className="text-3xl font-bold tracking-tight text-white xl:text-4xl">
            MeshDefend GTM OS
          </span>
        </div>
      </aside>
    </main>
  );
}
