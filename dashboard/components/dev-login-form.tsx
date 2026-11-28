"use client";

import { useState, type FormEvent } from "react";
import { signIn } from "next-auth/react";
import { ArrowRight, LoaderCircle } from "lucide-react";

export function DevLoginForm() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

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
      setError("Email or password is incorrect.");
      setPending(false);
      return;
    }
    window.location.assign("/");
  }

  return <form className="dev-login-form" onSubmit={submit}>
    <label htmlFor="dev-email">Email</label>
    <input id="dev-email" name="email" type="email" autoComplete="username" required />
    <label htmlFor="dev-password">Password</label>
    <input id="dev-password" name="password" type="password" autoComplete="current-password" required />
    {error && <p className="dev-login-error" role="alert">{error}</p>}
    <button className="microsoft-signin" type="submit" disabled={pending}>
      <span>{pending ? "Signing in…" : "Sign in"}</span>
      {pending ? <LoaderCircle size={16} className="dev-login-spinner" /> : <ArrowRight size={16} />}
    </button>
    <small className="dev-login-note">Temporary local development access · member permissions only</small>
  </form>;
}
