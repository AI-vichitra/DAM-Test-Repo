import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Shield } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ApiError, apiFetch, setStoredSession } from "../lib/api";

export function SignInPage() {
  const { refreshMe } = useAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState<"signin" | "register" | "verify">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [functionName, setFunctionName] = useState("Creative");
  const [code, setCode] = useState("");
  const [linkOtp, setLinkOtp] = useState("");
  const [needsLinkConfirm, setNeedsLinkConfirm] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      const res = await apiFetch<{ access_token: string; active_org_id: string | null }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setStoredSession(res.access_token, res.active_org_id);
      await refreshMe();
      navigate("/browse");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleDev = async () => {
    setError("");
    setInfo("");
    if (!email.trim()) {
      setError("Enter your email first to continue with Google (dev mode).");
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{
        access_token?: string;
        active_org_id?: string | null;
        link_confirmation_required?: boolean;
        message?: string;
      }>("/api/auth/google/dev", {
        method: "POST",
        body: JSON.stringify({ email, name: name || email.split("@")[0] }),
      });
      if (res.link_confirmation_required) {
        setNeedsLinkConfirm(true);
        setInfo(res.message || "Confirmation code sent to your email. Sign in with password or confirm linking.");
      } else if (res.access_token) {
        setStoredSession(res.access_token, res.active_org_id || null);
        await refreshMe();
        navigate("/browse");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Google sign in failed");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const loginRes = await apiFetch<{ access_token: string; active_org_id: string | null }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setStoredSession(loginRes.access_token, loginRes.active_org_id);
      await apiFetch("/api/auth/link-method", {
        method: "POST",
        body: JSON.stringify({ provider: "google", confirmation_code: linkOtp }),
      });
      await refreshMe();
      navigate("/browse");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Linking failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await apiFetch("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, name, function_name: functionName }),
      });
      setInfo("Account created. Enter the verification code sent to your email (check backend logs in dev).");
      setTab("verify");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setBusy(true);
    try {
      await apiFetch("/api/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ email, code }),
      });
      setInfo("Email verified! You can now sign in.");
      setTab("signin");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#3B66F5] text-lg font-bold text-white">
              D
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">DAM Workspace</h1>
              <p className="text-xs text-slate-500">Governed Digital Asset Management</p>
            </div>
          </div>
          <Link
            to="/superadmin"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <Shield className="h-3.5 w-3.5" />
            Superadmin
          </Link>
        </div>

        <div className="mb-5 flex rounded-lg bg-slate-100 p-1 text-sm font-medium">
          {(["signin", "register", "verify"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setError("");
              }}
              className={`flex-1 rounded-md py-1.5 capitalize transition ${
                tab === t ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t === "signin" ? "Sign in" : t === "register" ? "Sign up" : "Verify email"}
            </button>
          ))}
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        {info && (
          <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-700">
            {info}
          </div>
        )}

        {tab === "signin" && !needsLinkConfirm && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Work Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@agency.com"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#3B66F5] py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {busy ? "Signing in..." : "Sign in"}
            </button>

            <div className="relative py-2 text-center text-xs text-slate-400">
              <span className="bg-white px-2">or</span>
              <div className="absolute inset-x-0 top-1/2 -z-10 border-t border-slate-200" />
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleDev}
              className="w-full rounded-lg border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Continue with Google (Dev)
            </button>
          </form>
        )}

        {tab === "signin" && needsLinkConfirm && (
          <form onSubmit={handleConfirmLink} className="space-y-4">
            <p className="text-xs text-slate-600">
              Confirm linking Google sign-in to <strong>{email}</strong> by entering your password and the confirmation code.
            </p>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Existing account password"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              value={linkOtp}
              onChange={(e) => setLinkOtp(e.target.value)}
              placeholder="6-digit confirmation code"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white"
              >
                Confirm & Link
              </button>
              <button
                type="button"
                onClick={() => setNeedsLinkConfirm(false)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {tab === "register" && (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Function</label>
              <input
                type="text"
                value={functionName}
                onChange={(e) => setFunctionName(e.target.value)}
                placeholder="Creative, CS, HR..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Work Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-[#3B66F5] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#3B66F5] py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {busy ? "Creating account..." : "Create DAM Account"}
            </button>
          </form>
        )}

        {tab === "verify" && (
          <form onSubmit={handleVerify} className="space-y-4">
            <p className="text-xs text-slate-500">
              For accounts created via <strong>Sign up</strong>. If you received an agency invitation link &amp; code, open the{" "}
              <code>/invite/&lt;token&gt;</code> link from your email instead.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Verification Code</label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#3B66F5] py-2.5 text-sm font-semibold text-white"
            >
              Verify Email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
