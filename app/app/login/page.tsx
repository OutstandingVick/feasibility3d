"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";
import { useSession } from "@/components/SessionProvider";
import { InstallButton } from "@/components/Pwa";

export default function LoginPage() {
  const { login, authEnabled } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg px-6 py-12">
      <div className="mb-10 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG brand assets */}
        <img src="/brand/mark.svg" alt="" className="h-9 w-9 shrink-0" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/wordmark.svg" alt="Feasibility3D" className="h-4 w-auto" />
      </div>
      <h1 className="mb-10 max-w-md text-center font-display text-[44px] font-normal leading-[1.1] text-text">
        Every spill, measured.
      </h1>
      <div className="card w-full max-w-sm p-8">

        {!authEnabled && (
          <div className="mb-4 rounded-[10px] bg-info/10 px-3 py-2 text-xs text-info">
            <ShieldCheck className="mr-1 inline h-3.5 w-3.5" />
            Authentication is not enabled on this engine.
          </div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs text-muted">Email</label>
            <input
              type="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="h-11 w-full rounded-[12px] bg-surface3 px-3 text-sm text-text outline-none placeholder:text-faint focus:ring-2 focus:ring-text/15"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-muted">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="h-11 w-full rounded-[12px] bg-surface3 px-3 text-sm text-text outline-none placeholder:text-faint focus:ring-2 focus:ring-text/15"
            />
          </div>

          {error && <p className="text-xs text-danger">{error}</p>}

          <button
            type="submit"
            disabled={busy || !authEnabled}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-[12px] btn-primary text-sm font-medium transition-colors disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Sign in
          </button>
        </form>
        <div className="mt-4 flex justify-center">
          <InstallButton />
        </div>
      </div>
      <p className="mt-8 text-xs text-faint">Found, measured and recorded — on the record.</p>
    </div>
  );
}
