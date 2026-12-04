"use client";

import { useEffect, useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, LoaderCircle, ShieldCheck } from "lucide-react";

const LAST_EMAIL_STORAGE_KEY = "meshdefend-login-email";

const DEPARTMENTS = [
  "GTM / Sales",
  "Security Intel",
  "Content",
  "Leadership",
] as const;

type AuthMode = "signin" | "signup" | "verify_signup" | "forgot" | "reset_confirm";

export function DevLoginForm() {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [department, setDepartment] = useState<string>("GTM / Sales");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  useEffect(() => {
    try {
      const remembered = window.sessionStorage.getItem(LAST_EMAIL_STORAGE_KEY);
      if (remembered) setEmail(remembered);
    } catch {}
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  function persistEmail(val: string) {
    setEmail(val);
    try {
      window.sessionStorage.setItem(LAST_EMAIL_STORAGE_KEY, val);
    } catch {}
  }

  function switchMode(next: AuthMode) {
    setMode(next);
    setError("");
    setNotice("");
    setOtpCode("");
    setResendCooldown(0);
    if (next !== "signup" && next !== "verify_signup") {
      setConfirmPassword("");
    }
  }

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setPending(true);
    try {
      const submittedEmail = email.trim().toLowerCase();
      persistEmail(submittedEmail);
      const result = await signIn("credentials", {
        email: submittedEmail,
        password,
        redirect: false,
      });
      if (!result?.ok || result.error || !result.url) {
        setError("Invalid email or password, or account is not active.");
        setPending(false);
        return;
      }
      window.location.replace("/");
    } catch {
      setError("Could not sign in. Please try again.");
      setPending(false);
    }
  }

  async function handleRequestSignupOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (password !== confirmPassword) {
      setError("Passwords do not match. Re-enter the same password.");
      return;
    }
    setPending(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      persistEmail(cleanEmail);
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: cleanEmail,
          department,
          password,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Could not send verification code.");
        setPending(false);
        return;
      }
      setNotice(`Verification code sent to ${cleanEmail}. Check your inbox (and spam folder); it expires in 10 minutes.`);
      setResendCooldown(60);
      setMode("verify_signup");
    } catch {
      setError("Network error while sending verification code.");
    } finally {
      setPending(false);
    }
  }

  async function handleVerifySignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          code: otpCode.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Verification code is invalid or expired.");
        setPending(false);
        return;
      }
      const loginRes = await signIn("credentials", {
        email: cleanEmail,
        password,
        redirect: false,
      });
      if (!loginRes?.ok || loginRes.error || !loginRes.url) {
        setNotice("Account verified! Sign in with your new password.");
        switchMode("signin");
        setPending(false);
        return;
      }
      window.location.replace("/");
    } catch {
      setError("Could not complete verification. Please try again.");
      setPending(false);
    }
  }

  async function handleRequestResetOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setPending(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      persistEmail(cleanEmail);
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Could not send reset code.");
        setPending(false);
        return;
      }
      setNotice(`If an account exists for ${cleanEmail}, a 6-digit reset code has been emailed. It expires in 10 minutes.`);
      setResendCooldown(60);
      setMode("reset_confirm");
    } catch {
      setError("Network error while requesting password reset.");
    } finally {
      setPending(false);
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match. Re-enter the same password.");
      return;
    }
    setPending(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          code: otpCode.trim(),
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || "Could not reset password.");
        setPending(false);
        return;
      }
      const loginRes = await signIn("credentials", {
        email: cleanEmail,
        password: newPassword,
        redirect: false,
      });
      if (loginRes?.ok && !loginRes.error && loginRes.url) {
        window.location.replace("/");
        return;
      }
      setPassword("");
      setConfirmPassword("");
      setNewPassword("");
      setNotice("Password updated. Sign in with your new password.");
      switchMode("signin");
    } catch {
      setError("Could not reset password. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="login-reveal-2 mt-6 text-3xl font-bold tracking-tight text-neutral-950 dark:text-zinc-100">
        {mode === "signup"
          ? "Create account"
          : mode === "verify_signup"
            ? "Verify email"
            : mode === "forgot" || mode === "reset_confirm"
              ? "Reset password"
              : "Sign in"}
      </h1>
      {/* Clean Black / White / Orange Mode Tabs */}
      <div className="grid grid-cols-2 rounded-xl border border-neutral-200 bg-neutral-100 p-1 text-xs font-semibold dark:border-zinc-800 dark:bg-zinc-900">
        <button
          type="button"
          onClick={() => switchMode("signin")}
          className={`h-8 cursor-pointer rounded-lg transition-all ${
            mode === "signin" || mode === "forgot" || mode === "reset_confirm"
              ? "bg-white text-neutral-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100"
              : "text-neutral-500 hover:text-neutral-900 dark:text-zinc-400 dark:hover:text-zinc-200"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => switchMode("signup")}
          className={`h-8 cursor-pointer rounded-lg transition-all ${
            mode === "signup" || mode === "verify_signup"
              ? "bg-white text-neutral-950 shadow-xs dark:bg-zinc-800 dark:text-zinc-100"
              : "text-neutral-500 hover:text-neutral-900 dark:text-zinc-400 dark:hover:text-zinc-200"
          }`}
        >
          Create account
        </button>
      </div>

      {notice && (
        <p className="rounded-xl border border-neutral-900/15 bg-neutral-950 px-3 py-2.5 text-xs font-medium text-white dark:border-zinc-700 dark:bg-zinc-900">
          {notice}
        </p>
      )}

      {mode === "signin" && (
        <form className="space-y-4" onSubmit={handleSignIn}>
          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Work Email
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@meshdefend.ai"
              value={email}
              onChange={(e) => persistEmail(e.target.value)}
              required
              className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3.5 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="auth-password" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
                Password
              </label>
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className="cursor-pointer text-[11px] font-medium text-neutral-500 transition-colors hover:text-[#f97316] dark:text-zinc-400"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <input
                id="auth-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-11 w-full rounded-xl border border-neutral-200 bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="group relative flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#f97316] hover:shadow-lg hover:shadow-[#f97316]/25 active:translate-y-0 disabled:cursor-wait disabled:opacity-75 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#f97316] dark:hover:text-white"
          >
            <span>{pending ? "Signing in…" : "Sign in"}</span>
            {pending ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <ArrowRight size={16} className="transition-transform duration-200 group-hover:translate-x-1" />
            )}
          </button>
        </form>
      )}

      {mode === "signup" && (
        <form className="space-y-3.5" onSubmit={handleRequestSignupOtp}>
          <div className="space-y-1">
            <label htmlFor="signup-name" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Full Name
            </label>
            <input
              id="signup-name"
              type="text"
              autoComplete="name"
              placeholder="Aaryan Upadhyay"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              required
              className="h-10.5 w-full rounded-xl border border-neutral-200 bg-white px-3.5 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="signup-email" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              MeshDefend Email <span className="text-[11px] font-normal text-neutral-400 dark:text-zinc-500">(@meshdefend.ai)</span>
            </label>
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              placeholder="name@meshdefend.ai"
              value={email}
              onChange={(e) => persistEmail(e.target.value)}
              required
              className="h-10.5 w-full rounded-xl border border-neutral-200 bg-white px-3.5 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="signup-dept" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Team / Department
            </label>
            <select
              id="signup-dept"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="h-10.5 w-full rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-950 outline-none transition-all hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-zinc-700"
            >
              {DEPARTMENTS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="signup-password" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Password <span className="text-[11px] font-normal text-neutral-400 dark:text-zinc-500">(10+ characters)</span>
            </label>
            <div className="relative">
              <input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Create a strong password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={10}
                required
                className="h-10.5 w-full rounded-xl border border-neutral-200 bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:hover:border-zinc-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="signup-confirm-password" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Confirm Password
            </label>
            <div className="relative">
              <input
                id="signup-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={10}
                required
                className={`h-10.5 w-full rounded-xl border bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 focus:ring-4 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 ${
                  confirmPassword.length > 0 && password !== confirmPassword
                    ? "border-[#f97316] focus:border-[#f97316] focus:ring-[#f97316]/15"
                    : "border-neutral-200 hover:border-neutral-400 focus:border-[#f97316] focus:ring-[#f97316]/15 dark:border-zinc-800 dark:hover:border-zinc-700"
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {confirmPassword.length > 0 && password !== confirmPassword && (
              <p className="text-[11px] font-medium text-[#c2410c] dark:text-orange-400">
                Passwords do not match.
              </p>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="group flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#f97316] hover:shadow-lg hover:shadow-[#f97316]/25 disabled:cursor-wait disabled:opacity-75 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#f97316] dark:hover:text-white"
          >
            <span>{pending ? "Sending verification code…" : "Continue with Email Code"}</span>
            {pending ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowRight size={16} />}
          </button>
        </form>
      )}

      {mode === "verify_signup" && (
        <form className="space-y-4" onSubmit={handleVerifySignup}>
          <div className="space-y-1.5">
            <label htmlFor="signup-otp" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              6-Digit Verification Code
            </label>
            <input
              id="signup-otp"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="000000"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, "").slice(0, 6))}
              required
              className="h-12 w-full rounded-xl border border-neutral-200 bg-white px-4 text-center font-mono text-lg tracking-[0.35em] text-neutral-950 outline-none transition-all hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending || otpCode.length !== 6}
            className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all hover:bg-[#f97316] disabled:cursor-not-allowed disabled:opacity-65 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#f97316] dark:hover:text-white"
          >
            {pending ? <LoaderCircle size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
            <span>{pending ? "Joining workspace…" : "Verify & Join MeshDefend"}</span>
          </button>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => switchMode("signup")}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <ArrowLeft size={13} />
              Back to details
            </button>
            <button
              type="button"
              disabled={pending || resendCooldown > 0}
              onClick={() => void handleRequestSignupOtp({ preventDefault() {} } as FormEvent<HTMLFormElement>)}
              className="cursor-pointer text-xs font-semibold text-[#f97316] hover:underline disabled:cursor-not-allowed disabled:text-neutral-400"
            >
              {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : "Resend code"}
            </button>
          </div>
        </form>
      )}

      {mode === "forgot" && (
        <form className="space-y-4" onSubmit={handleRequestResetOtp}>
          <div className="space-y-1.5">
            <label htmlFor="forgot-email" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Registered Work Email
            </label>
            <input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="name@meshdefend.ai"
              value={email}
              onChange={(e) => persistEmail(e.target.value)}
              required
              className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-3.5 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending}
            className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all hover:bg-[#f97316] disabled:opacity-70 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#f97316] dark:hover:text-white"
          >
            {pending ? <LoaderCircle size={16} className="animate-spin" /> : <KeyRound size={15} />}
            <span>{pending ? "Sending reset code…" : "Send Reset Code"}</span>
          </button>

          <button
            type="button"
            onClick={() => switchMode("signin")}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            <ArrowLeft size={13} />
            Back to Sign in
          </button>
        </form>
      )}

      {mode === "reset_confirm" && (
        <form className="space-y-4" onSubmit={handleResetPassword}>
          <div className="space-y-1.5">
            <label htmlFor="reset-otp" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              6-Digit Reset Code
            </label>
            <input
              id="reset-otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              placeholder="000000"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D+/g, "").slice(0, 6))}
              required
              className="h-11 w-full rounded-xl border border-neutral-200 bg-white px-4 text-center font-mono text-base tracking-[0.3em] text-neutral-950 outline-none focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reset-new-pw" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              New Password <span className="text-[11px] font-normal text-neutral-400 dark:text-zinc-500">(10+ characters)</span>
            </label>
            <div className="relative">
              <input
                id="reset-new-pw"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Enter new password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={10}
                required
                className="h-11 w-full rounded-xl border border-neutral-200 bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all hover:border-neutral-400 focus:border-[#f97316] focus:ring-4 focus:ring-[#f97316]/15 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="reset-confirm-pw" className="block text-xs font-medium text-neutral-700 dark:text-zinc-300">
              Confirm New Password
            </label>
            <div className="relative">
              <input
                id="reset-confirm-pw"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                minLength={10}
                required
                className={`h-11 w-full rounded-xl border bg-white pl-3.5 pr-10 text-sm text-neutral-950 outline-none transition-all placeholder:text-neutral-400 focus:ring-4 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 ${
                  confirmPassword.length > 0 && newPassword !== confirmPassword
                    ? "border-[#f97316] focus:border-[#f97316] focus:ring-[#f97316]/15"
                    : "border-neutral-200 hover:border-neutral-400 focus:border-[#f97316] focus:ring-[#f97316]/15 dark:border-zinc-800"
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                className="absolute right-2.5 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {confirmPassword.length > 0 && newPassword !== confirmPassword && (
              <p className="text-[11px] font-medium text-[#c2410c] dark:text-orange-400">
                Passwords do not match.
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-[#f97316]/40 bg-[#fff7ed] px-3 py-2 text-xs font-medium text-[#c2410c] dark:border-[#f97316]/35 dark:bg-[#f97316]/12 dark:text-orange-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={pending || otpCode.length !== 6}
            className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-neutral-950 px-4 text-sm font-semibold text-white transition-all hover:bg-[#f97316] disabled:opacity-65 dark:bg-white dark:text-zinc-950 dark:hover:bg-[#f97316] dark:hover:text-white"
          >
            {pending && <LoaderCircle size={16} className="animate-spin" />}
            <span>{pending ? "Updating password…" : "Reset Password & Sign in"}</span>
          </button>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => switchMode("forgot")}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-950 dark:text-zinc-400 dark:hover:text-zinc-100"
            >
              <ArrowLeft size={13} />
              Change email
            </button>
            <button
              type="button"
              disabled={pending || resendCooldown > 0}
              onClick={() => void handleRequestResetOtp({ preventDefault() {} } as FormEvent<HTMLFormElement>)}
              className="cursor-pointer text-xs font-semibold text-[#f97316] hover:underline disabled:cursor-not-allowed disabled:text-neutral-400"
            >
              {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : "Resend code"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
