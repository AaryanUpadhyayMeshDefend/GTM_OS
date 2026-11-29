"use client";

import { useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";

export function DevLoginForm() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const form = new FormData(event.currentTarget);
    const result = await signIn("credentials", {
      email: form.get("email"),
      password: form.get("password"),
      redirect: false,
    });
    if (!result?.ok || !result.url) {
      setError("Invalid email or password.");
      setPending(false);
      return;
    }
    window.location.assign("/");
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <div className="space-y-1.5">
        <label htmlFor="dev-email" className="block text-xs font-medium text-neutral-700">
          Email
        </label>
        <input
          id="dev-email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="name@meshdefend.com"
          required
          className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3.5 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="dev-password" className="block text-xs font-medium text-neutral-700">
          Password
        </label>
        <div className="relative">
          <input
            id="dev-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder="••••••••"
            required
            className="h-11 w-full rounded-xl border border-neutral-200 bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15"
          />
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c]"
        >
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="group relative flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#f97316] hover:shadow-lg hover:shadow-[#f97316]/25 active:translate-y-0 disabled:cursor-wait disabled:opacity-75"
      >
        <span>{pending ? "Signing in…" : "Sign in"}</span>
        {pending ? (
          <LoaderCircle size={16} className="animate-spin" />
        ) : (
          <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" />
        )}
      </button>
    </form>
  );
}
