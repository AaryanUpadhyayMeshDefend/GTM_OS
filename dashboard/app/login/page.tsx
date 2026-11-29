import { isDevLoginConfigured, isEntraConfigured } from "@/auth";
import { LoginButton } from "@/components/login-button";
import { DevLoginForm } from "@/components/dev-login-form";

export const dynamic = "force-dynamic";

export default function LoginPage() {
  const databaseConfigured = Boolean(process.env.DATABASE_URL);
  const devLoginConfigured = isDevLoginConfigured && databaseConfigured;
  const entraConfigured = isEntraConfigured && databaseConfigured;

  return (
    <main className="grid min-h-screen grid-cols-1 bg-white text-neutral-950 lg:grid-cols-12">
      {/* Left Clean White Form Surface */}
      <section className="relative flex flex-col justify-center bg-white px-6 py-10 sm:px-12 lg:col-span-5 lg:px-14">
        <div className="mx-auto w-full max-w-[360px]">
          <div className="login-reveal-1 flex items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-xs">
              <img
                src="/meshdefend-logo.png"
                alt="MeshDefend"
                className="size-full scale-[1.35] object-contain"
              />
            </div>
            <span className="text-lg font-bold tracking-tight text-neutral-950">MeshDefend</span>
          </div>

          <h1 className="login-reveal-2 mt-10 text-3xl font-bold tracking-tight text-neutral-950">
            Sign in
          </h1>

          <div className="login-reveal-3 mt-6">
            {devLoginConfigured ? (
              <DevLoginForm />
            ) : entraConfigured ? (
              <LoginButton />
            ) : (
              <div className="rounded-xl border border-[#f97316]/35 bg-[#fff7ed] p-3.5 text-xs text-[#9a3412]">
                Sign-in is not configured in environment variables.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Right Pure Black + Orange Animated Kinetic Canvas */}
      <aside className="relative hidden items-center justify-center overflow-hidden bg-[#09090b] lg:col-span-7 lg:flex">
        {/* Monochrome Tactical Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.05)_1px,transparent_1px)] [background-size:48px_48px] [mask-image:radial-gradient(circle_at_center,black_30%,transparent_80%)]"
        />

        {/* Animated Orange Radial Glow */}
        <div
          aria-hidden="true"
          className="login-orb-1 pointer-events-none absolute size-[460px] rounded-full bg-radial from-[#f97316]/25 via-[#f97316]/8 to-transparent blur-3xl"
        />

        {/* Vertical Orange Light Sweep */}
        <div
          aria-hidden="true"
          className="login-scan-line pointer-events-none absolute inset-x-0 top-0 h-28 bg-linear-to-b from-transparent via-[#f97316]/12 to-transparent"
        />

        {/* Kinetic Orbital Core */}
        <div className="relative flex size-[420px] items-center justify-center">
          {/* Expanding Orange Pulse Waves */}
          <span
            aria-hidden="true"
            className="login-pulse-wave pointer-events-none absolute size-52 rounded-full border border-[#f97316]/40"
          />
          <span
            aria-hidden="true"
            className="login-pulse-wave-delay pointer-events-none absolute size-52 rounded-full border border-white/20"
          />

          {/* Rotating Outer White/Orange Ring */}
          <div
            aria-hidden="true"
            className="login-orbit-ring pointer-events-none absolute inset-0 rounded-full border border-white/10"
          >
            <span className="absolute -top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full bg-[#f97316] shadow-[0_0_20px_#f97316]" />
            <span className="absolute -bottom-1 left-1/2 size-2 -translate-x-1/2 rounded-full bg-white shadow-[0_0_12px_#ffffff]" />
          </div>

          {/* Reverse Rotating Dashed Orange Ring */}
          <div
            aria-hidden="true"
            className="login-orbit-ring-reverse pointer-events-none absolute inset-12 rounded-full border border-dashed border-[#f97316]/35"
          >
            <span className="absolute right-3 top-1/2 size-2.5 -translate-y-1/2 rounded-full bg-[#f97316] shadow-[0_0_16px_#f97316]" />
          </div>

          {/* Static Inner Ring */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-24 rounded-full border border-white/10"
          />

          {/* Center Animated Logo Node */}
          <div className="login-reveal-2 relative z-10 flex size-24 items-center justify-center overflow-hidden rounded-3xl border border-white/15 bg-white shadow-[0_0_50px_rgba(249,115,22,0.3)]">
            <img
              src="/meshdefend-logo.png"
              alt="MeshDefend"
              className="size-full scale-[1.35] object-contain"
            />
          </div>
        </div>
      </aside>
    </main>
  );
}
