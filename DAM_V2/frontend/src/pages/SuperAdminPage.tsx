import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CheckCircle2, PauseCircle, Plus, Shield, Trash2 } from "lucide-react";
import { ApiError, apiFetch, getSuperadminToken, setSuperadminToken } from "../lib/api";

interface AgencyRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  external_links_enabled: boolean;
  created_at: string;
}

export function SuperAdminPage() {
  const [token, setToken] = useState<string | null>(() => getSuperadminToken());
  const [email, setEmail] = useState("superadmin@dam.dev");
  const [password, setPassword] = useState("");
  const [agencies, setAgencies] = useState<AgencyRow[]>([]);
  const [orgName, setOrgName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [createdInvite, setCreatedInvite] = useState<{
    token: string;
    email: string;
    verification_code: string;
    email_sent?: boolean;
    email_error?: string | null;
  } | null>(null);
  const [error, setError] = useState("");

  const loadAgencies = useCallback(async () => {
    if (!token) return;
    try {
      const rows = await apiFetch<AgencyRow[]>("/api/superadmin/agencies", { superadmin: true });
      setAgencies(rows);
    } catch {
      setSuperadminToken(null);
      setToken(null);
    }
  }, [token]);

  useEffect(() => {
    void loadAgencies();
  }, [loadAgencies]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const res = await apiFetch<{ access_token: string }>("/api/superadmin/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setSuperadminToken(res.access_token);
      setToken(res.access_token);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Superadmin login failed");
    }
  };

  const handleCreateAgency = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setCreatedInvite(null);
    try {
      const res = await apiFetch<{
        id: string;
        name: string;
        admin_invite?: { token: string; email: string; verification_code: string } | null;
      }>("/api/superadmin/agencies", {
        method: "POST",
        superadmin: true,
        body: JSON.stringify({ name: orgName, admin_email: adminEmail.trim() || null }),
      });
      setOrgName("");
      setAdminEmail("");
      if (res.admin_invite) setCreatedInvite(res.admin_invite);
      await loadAgencies();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create agency");
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900">Super Admin Portal</h1>
              <p className="text-xs text-slate-500">Stage 1 · Create and govern isolated agency workspaces</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/browse"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Workspace
            </Link>
            {token && (
              <button
                type="button"
                onClick={() => {
                  setSuperadminToken(null);
                  setToken(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Sign out
              </button>
            )}
          </div>
        </div>

        {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}

        {!token ? (
          <form onSubmit={handleLogin} className="mx-auto max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-semibold text-slate-900">Super Admin Sign In</h2>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Superadmin password"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button type="submit" className="w-full rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white">
              Sign In
            </button>
          </form>
        ) : (
          <>
            <form onSubmit={handleCreateAgency} className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
              <h2 className="text-sm font-semibold text-slate-900">Create Agency Workspace</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Automatically seeds default verticals (Real Estate, B2B, B2C), managed data sets, and naming rules.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Agency name (e.g. CogCulture)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Org admin email (optional)"
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-4 w-4" />
                  Create Workspace
                </button>
              </div>

              {createdInvite && (
                <div className="mt-4 space-y-1.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <div>
                    Admin invite generated for <strong>{createdInvite.email}</strong>:{" "}
                    <Link className="font-semibold underline" to={`/invite/${createdInvite.token}`}>
                      {window.location.origin}/invite/{createdInvite.token}
                    </Link>{" "}
                    · Code: <code>{createdInvite.verification_code}</code>
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    {createdInvite.email_sent
                      ? "Email dispatched via SMTP."
                      : `Email not sent via SMTP (${createdInvite.email_error || "dev mode"}) — share the link & code above directly.`}
                  </div>
                </div>
              )}
            </form>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">Agency</th>
                    <th className="px-5 py-3">Workspace ID</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agencies.map((ag) => (
                    <tr key={ag.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 font-medium text-slate-900">{ag.name}</td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-500">{ag.id}</td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${
                            ag.status === "active"
                              ? "bg-emerald-50 text-emerald-700"
                              : ag.status === "pending"
                                ? "bg-amber-50 text-amber-700"
                                : "bg-red-50 text-red-700"
                          }`}
                        >
                          {ag.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex gap-2">
                          {ag.status !== "active" && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/superadmin/agencies/${ag.id}/approve`, {
                                  method: "POST",
                                  superadmin: true,
                                });
                                await loadAgencies();
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          )}
                          {ag.status === "active" && (
                            <button
                              type="button"
                              onClick={async () => {
                                await apiFetch(`/api/superadmin/agencies/${ag.id}/suspend`, {
                                  method: "POST",
                                  superadmin: true,
                                });
                                await loadAgencies();
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-100"
                            >
                              <PauseCircle className="h-3.5 w-3.5" />
                              Suspend
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`Permanently delete workspace "${ag.name}" and all its files/data?`)) {
                                return;
                              }
                              setError("");
                              try {
                                await apiFetch(`/api/superadmin/agencies/${ag.id}`, {
                                  method: "DELETE",
                                  superadmin: true,
                                });
                                await loadAgencies();
                              } catch (err) {
                                setError(err instanceof ApiError ? err.message : "Failed to delete agency");
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {agencies.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-400">
                        No agency workspaces created yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
