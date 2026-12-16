import React, { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ApiError, apiFetch, setStoredSession } from "../lib/api";

interface InviteMeta {
  valid: boolean;
  status: string;
  email: string;
  role: string;
  org_name: string;
  expires_at: string;
}

export function InviteAcceptPage() {
  const { token = "" } = useParams();
  const { me, refreshMe } = useAuth();
  const navigate = useNavigate();

  const [meta, setMeta] = useState<InviteMeta | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<InviteMeta>(`/api/invites/validate/${encodeURIComponent(token)}`)
      .then(setMeta)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Invite not found"))
      .finally(() => setLoading(false));
  }, [token]);

  const handleOnboard = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await apiFetch<{ access_token: string; org_id: string }>(
        `/api/auth/invite/${encodeURIComponent(token)}/onboard`,
        {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            password,
            verification_code: otp.trim(),
          }),
        },
      );
      setStoredSession(res.access_token, res.org_id);
      await refreshMe();
      navigate("/browse");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to activate invitation");
    } finally {
      setBusy(false);
    }
  };

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await apiFetch<{ access_token: string; org_id: string }>(`/api/auth/invite/${encodeURIComponent(token)}`, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim() || null,
          verification_code: otp.trim() || null,
        }),
      });
      setStoredSession(res.access_token, res.org_id);
      await refreshMe();
      navigate("/browse");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to accept invite");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-bold text-slate-900">Agency Invitation</h1>
        {loading ? (
          <p className="mt-4 text-sm text-slate-500">Checking invitation...</p>
        ) : !meta ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="font-semibold text-slate-900">{meta.org_name}</div>
              <div className="mt-1 text-xs text-slate-600">
                Invited email: <span className="font-medium">{meta.email}</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-600">
                Role: <span className="font-medium capitalize">{meta.role.replace("_", " ")}</span> · Status:{" "}
                <span className="font-medium">{meta.status}</span>
              </div>
            </div>

            {!meta.valid ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                This invitation is {meta.status} and can no longer be accepted.
              </div>
            ) : !me ? (
              <form onSubmit={handleOnboard} className="space-y-3">
                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {error}
                  </div>
                )}
                <p className="text-xs text-slate-600">
                  Set your name and password and enter the verification code sent to <strong>{meta.email}</strong> to join immediately.
                </p>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Shivam"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Password (min 8 characters)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create password"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Verification Code</label>
                  <input
                    type="text"
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="6-digit code from email"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg bg-[#3B66F5] py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {busy ? "Activating..." : "Create Account & Join Workspace"}
                </button>
                <div className="pt-1 text-center text-xs text-slate-500">
                  Already have a DAM account?{" "}
                  <Link className="font-medium text-[#3B66F5] hover:underline" to="/signin">
                    Sign in first
                  </Link>
                </div>
              </form>
            ) : (
              <form onSubmit={handleAccept} className="space-y-3">
                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {error}
                  </div>
                )}
                <div className="text-xs text-slate-600">
                  Signed in as <strong>{me.user.email}</strong>
                </div>
                {me.user.email.toLowerCase() !== meta.email.toLowerCase() && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Verification Code (sent to {meta.email})
                    </label>
                    <input
                      type="text"
                      required
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      placeholder="6-digit code"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Display Name (optional)</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={me.user.name || "Your name"}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg bg-[#3B66F5] py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  {busy ? "Accepting..." : "Accept Invitation & Enter Workspace"}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
