import { isDevLoginConfigured, isEntraConfigured } from "@/auth";
import { LoginButton } from "@/components/login-button";
import { DevLoginForm } from "@/components/dev-login-form";

export const dynamic = "force-dynamic";

const meshNodes = [
  { x: 300, y: 74, delay: "0s" },
  { x: 496, y: 187, delay: "0.4s" },
  { x: 496, y: 413, delay: "0.9s" },
  { x: 300, y: 526, delay: "1.4s" },
  { x: 104, y: 413, delay: "1.9s" },
  { x: 104, y: 187, delay: "2.3s" },
  { x: 300, y: 148, delay: "0.2s" },
  { x: 432, y: 224, delay: "0.7s" },
  { x: 432, y: 376, delay: "1.2s" },
  { x: 300, y: 452, delay: "1.7s" },
  { x: 168, y: 376, delay: "2.1s" },
  { x: 168, y: 224, delay: "2.5s" },
] as const;

const meshEdges = [
  "M300 74 L496 187 L496 413 L300 526 L104 413 L104 187 Z",
  "M300 148 L432 224 L432 376 L300 452 L168 376 L168 224 Z",
  "M300 74 L300 300 L496 413",
  "M496 187 L300 300 L104 413",
  "M104 187 L300 300 L300 526",
  "M300 74 L432 224",
  "M496 187 L432 376",
  "M496 413 L300 452",
  "M300 526 L168 376",
  "M104 413 L168 224",
  "M104 187 L300 148",
] as const;

const signalLines = [
  "M300 74 L300 300",
  "M496 187 L300 300",
  "M496 413 L300 300",
  "M300 526 L300 300",
  "M104 413 L300 300",
  "M104 187 L300 300",
] as const;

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

      {/* Right Pure Black + Orange Geometric Mesh Artwork */}
      <aside className="relative hidden items-center justify-center overflow-hidden bg-[#070709] lg:col-span-7 lg:flex">
        {/* Precision Monochrome Line Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(circle_at_center,black_38%,transparent_88%)]"
        />

        {/* Ambient Warm Orange Backlight */}
        <div
          aria-hidden="true"
          className="login-orb-1 pointer-events-none absolute size-[540px] rounded-full bg-radial from-[#f97316]/28 via-[#ea580c]/10 to-transparent blur-3xl"
        />

        {/* Corner Architectural Framing Brackets */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-7">
          <span className="absolute left-0 top-0 h-5 w-5 border-l-2 border-t-2 border-white/25" />
          <span className="absolute right-0 top-0 h-5 w-5 border-r-2 border-t-2 border-[#f97316]/70" />
          <span className="absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 border-[#f97316]/70" />
          <span className="absolute bottom-0 right-0 h-5 w-5 border-b-2 border-r-2 border-white/25" />
        </div>

        {/* Geometric Kinetic Shield / Mesh Sculpture */}
        <div className="relative flex size-[560px] items-center justify-center">
          {/* Rotating Orange Radar Sweep Cone */}
          <div
            aria-hidden="true"
            className="login-radar-sweep pointer-events-none absolute size-[460px] rounded-full opacity-80"
            style={{
              background:
                "conic-gradient(from 0deg, transparent 0deg 285deg, rgba(249, 115, 22, 0.06) 325deg, rgba(249, 115, 22, 0.34) 357deg, rgba(255, 255, 255, 0.45) 360deg)",
              WebkitMaskImage: "radial-gradient(circle, transparent 14%, black 16%, black 98%, transparent 100%)",
              maskImage: "radial-gradient(circle, transparent 14%, black 16%, black 98%, transparent 100%)",
            }}
          />

          {/* Outer Precision Compass Ring */}
          <div
            aria-hidden="true"
            className="login-orbit-ring pointer-events-none absolute size-[500px] rounded-full border border-white/15"
          >
            <span className="absolute -top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full bg-[#f97316] shadow-[0_0_22px_#f97316]" />
            <span className="absolute -bottom-1 left-1/2 size-2 -translate-x-1/2 rounded-full bg-white shadow-[0_0_14px_#ffffff]" />
          </div>

          {/* Inner Dashed Orange Orbit Ring */}
          <div
            aria-hidden="true"
            className="login-orbit-ring-reverse pointer-events-none absolute size-[356px] rounded-full border border-dashed border-[#f97316]/45"
          >
            <span className="absolute left-1/2 -top-1 size-2 -translate-x-1/2 rounded-full bg-[#f97316] shadow-[0_0_16px_#f97316]" />
          </div>

          {/* Vector Geometric Mesh & Traveling Signal Packets */}
          <svg
            viewBox="0 0 600 600"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full"
            fill="none"
          >
            <defs>
              <radialGradient id="meshCenterGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#f97316" stopOpacity="0.35" />
                <stop offset="60%" stopColor="#f97316" stopOpacity="0.06" />
                <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
              </radialGradient>
            </defs>

            <circle cx="300" cy="300" r="226" fill="url(#meshCenterGlow)" />

            {/* Static White Mesh Lattice */}
            {meshEdges.map((d, i) => (
              <path
                key={i}
                d={d}
                stroke={i < 2 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)"}
                strokeWidth={i < 2 ? 1.25 : 1}
              />
            ))}

            {/* Animated Traveling Orange Pulses on Outer Hexagon */}
            <path
              d="M300 74 L496 187 L496 413 L300 526 L104 413 L104 187 Z"
              stroke="#f97316"
              strokeWidth="2"
              strokeLinecap="round"
              className="login-mesh-pulse"
            />
            <path
              d="M300 148 L432 224 L432 376 L300 452 L168 376 L168 224 Z"
              stroke="#ffffff"
              strokeOpacity="0.7"
              strokeWidth="1.5"
              strokeLinecap="round"
              className="login-mesh-pulse-slow"
            />

            {/* Radial Orange Pulse Flows */}
            {signalLines.map((d, idx) => (
              <path
                key={idx}
                d={d}
                stroke="#f97316"
                strokeWidth="1.75"
                strokeLinecap="round"
                className="login-mesh-pulse"
                style={{ animationDelay: `${idx * 0.55}s` }}
              />
            ))}

            {/* Glowing White + Orange Vertex Nodes */}
            {meshNodes.map((n, idx) => (
              <g key={idx}>
                <circle
                  cx={n.x}
                  cy={n.y}
                  r={idx < 6 ? 7 : 5}
                  fill="#f97316"
                  fillOpacity="0.3"
                  className="login-node-beacon"
                  style={{ animationDelay: n.delay }}
                />
                <circle
                  cx={n.x}
                  cy={n.y}
                  r={idx < 6 ? 3 : 2.2}
                  fill={idx % 2 === 0 ? "#ffffff" : "#f97316"}
                />
              </g>
            ))}
          </svg>

          {/* Expanding Pulse Rings From Center */}
          <span
            aria-hidden="true"
            className="login-pulse-wave pointer-events-none absolute size-36 rounded-3xl border border-[#f97316]/60"
          />
          <span
            aria-hidden="true"
            className="login-pulse-wave-delay pointer-events-none absolute size-36 rounded-3xl border border-white/30"
          />

          {/* Machined Center MeshDefend Emblem */}
          <div className="login-reveal-2 relative z-10 rounded-3xl border border-white/20 bg-neutral-950/90 p-2.5 shadow-[0_0_80px_rgba(249,115,22,0.45)] ring-1 ring-[#f97316]/40 backdrop-blur-xs">
            <div className="flex size-20 items-center justify-center overflow-hidden rounded-2xl bg-white">
              <img
                src="/meshdefend-logo.png"
                alt="MeshDefend"
                className="size-full scale-[1.35] object-contain"
              />
            </div>
          </div>
        </div>
      </aside>
    </main>
  );
}
