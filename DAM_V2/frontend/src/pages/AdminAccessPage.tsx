import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Download, Plus, Search, Trash2, X } from "lucide-react";
import { ApiError, apiFetch, formatDate, getInitials } from "../lib/api";
import type { AccessGrantItem, AccessRequestItem, OrgStructure, OrgUserItem } from "../lib/types";

export function AdminAccessPage() {
  const [grants, setGrants] = useState<AccessGrantItem[]>([]);
  const [requests, setRequests] = useState<AccessRequestItem[]>([]);
  const [users, setUsers] = useState<OrgUserItem[]>([]);
  const [structure, setStructure] = useState<OrgStructure | null>(null);

  const [tab, setTab] = useState<"grants" | "requests" | "handover">("grants");
  const [search, setSearch] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "all">("active");
  const [grantModalOpen, setGrantModalOpen] = useState(false);

  // Grant modal state
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [grantScopeType, setGrantScopeType] = useState<"vertical" | "company" | "project">("company");
  const [grantScopeId, setGrantScopeId] = useState("");
  const [grantDatasets, setGrantDatasets] = useState("");
  const [grantExpiryDays, setGrantExpiryDays] = useState("");

  // Handover state
  const [leaverId, setLeaverId] = useState("");
  const [takeoverId, setTakeoverId] = useState("");
  const [movingTeams, setMovingTeams] = useState(true);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const loadAll = useCallback(async () => {
    const [gRes, rRes, uRes, sRes] = await Promise.all([
      apiFetch<AccessGrantItem[]>(`/api/access/grants?include_inactive=${statusFilter === "all"}`),
      apiFetch<AccessRequestItem[]>("/api/access/requests"),
      apiFetch<OrgUserItem[]>("/api/users/list"),
      apiFetch<OrgStructure>("/api/orgs/structure"),
    ]);
    setGrants(gRes);
    setRequests(rRes);
    setUsers(uRes.filter((u) => u.approval_status === "active"));
    setStructure(sRes);
  }, [statusFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const scopeOptions = useMemo(() => {
    const map: Record<"vertical" | "company" | "project", { id: string; label: string }[]> = {
      vertical: [],
      company: [],
      project: [],
    };
    if (!structure) return map;
    for (const v of structure.verticals) {
      map.vertical.push({ id: v.id, label: v.name });
      for (const c of v.companies) {
        map.company.push({ id: c.id, label: `${v.name} / ${c.name}` });
        for (const p of c.projects) {
          map.project.push({ id: p.id, label: `${c.name} / ${p.name}${p.restricted ? " (NDA)" : ""}` });
        }
      }
    }
    return map;
  }, [structure]);

  useEffect(() => {
    const opts = scopeOptions[grantScopeType];
    if (opts.length > 0 && !opts.some((o) => o.id === grantScopeId)) {
      setGrantScopeId(opts[0].id);
    }
  }, [grantScopeType, scopeOptions, grantScopeId]);

  const activeGrants = grants.filter((g) => g.active);
  const uniquePeople = new Set(activeGrants.map((g) => g.principal_id)).size;
  const now = Date.now();
  const thirtyDays = now + 30 * 86400 * 1000;
  const expiringSoonCount = activeGrants.filter((g) => {
    if (!g.expires_at) return false;
    const t = new Date(g.expires_at).getTime();
    return t > now && t <= thirtyDays;
  }).length;
  const pendingRequests = requests.filter((r) => r.status === "pending");

  const filteredGrants = useMemo(() => {
    return grants.filter((g) => {
      if (scopeFilter && g.scope_type !== scopeFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${g.principal_name} ${g.principal_email} ${g.scope_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [grants, scopeFilter, search]);

  const exportCsv = () => {
    const header = ["Person", "Email", "Scope Type", "Scope", "Data Sets", "Role", "Granted", "Expires"];
    const rows = filteredGrants.map((g) => [
      g.principal_name,
      g.principal_email,
      g.scope_type,
      g.scope_name,
      g.data_sets ? g.data_sets.join(";") : "All data sets",
      g.principal_role || "member",
      formatDate(g.granted_at),
      g.expires_at ? formatDate(g.expires_at) : "No expiry",
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dam_access_grants.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (selectedUsers.length === 0 || !grantScopeId) {
      setErr("Choose at least one user and a target scope.");
      return;
    }
    try {
      const ds = grantDatasets
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const expiresAt = grantExpiryDays
        ? new Date(Date.now() + Number(grantExpiryDays) * 86400 * 1000).toISOString()
        : null;
      await apiFetch("/api/access/grants", {
        method: "POST",
        body: JSON.stringify({
          principal_type: "user",
          principal_ids: selectedUsers,
          scope_type: grantScopeType,
          scope_id: grantScopeId,
          data_sets: ds.length > 0 ? ds : null,
          expires_at: expiresAt,
        }),
      });
      setGrantModalOpen(false);
      setSelectedUsers([]);
      await loadAll();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Grant failed");
    }
  };

  const handleHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setMsg("");
    if (!leaverId || !takeoverId) {
      setErr("Select both source user and recipient colleague.");
      return;
    }
    try {
      const res = await apiFetch<{ handed_over_grants: number; revoked_grants: number }>(
        `/api/users/${leaverId}/deactivate`,
        {
          method: "POST",
          body: JSON.stringify({
            handover_to_user_ids: [takeoverId],
            handover_expiry_days: 90,
            moving_teams: movingTeams,
          }),
        },
      );
      setMsg(
        `Handed over ${res.handed_over_grants} grant(s) (90-day expiry) and revoked ${res.revoked_grants} previous grant(s).`,
      );
      await loadAll();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Handover failed");
    }
  };

  return (
    <div className="space-y-6">
      <div className="text-xs text-slate-500">Administration / Access management</div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Access management</h1>
          <p className="mt-0.5 text-sm text-slate-500">Review who can access each part of the workspace.</p>
        </div>
        <button
          type="button"
          onClick={() => setGrantModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#3B66F5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          Grant access
        </button>
      </div>

      {/* 3 KPI Stat Cards matching mockup */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Active grants</div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-slate-900">{activeGrants.length}</span>
            <span className="text-xs text-slate-500">Across {uniquePeople} people</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Expiring soon</div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-slate-900">{expiringSoonCount}</span>
            <span className="text-xs text-slate-500">Next 30 days</span>
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Requests waiting</div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-slate-900">{pendingRequests.length}</span>
            <span className="text-xs text-slate-500">Need a decision</span>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex gap-6 border-b border-slate-200 text-sm font-medium">
        <button
          type="button"
          onClick={() => setTab("grants")}
          className={`border-b-2 pb-2.5 ${
            tab === "grants" ? "border-[#3B66F5] font-semibold text-[#3B66F5]" : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          Grants
        </button>
        <button
          type="button"
          onClick={() => setTab("requests")}
          className={`border-b-2 pb-2.5 ${
            tab === "requests" ? "border-[#3B66F5] font-semibold text-[#3B66F5]" : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          Requests ({pendingRequests.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("handover")}
          className={`border-b-2 pb-2.5 ${
            tab === "handover" ? "border-[#3B66F5] font-semibold text-[#3B66F5]" : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          Handover
        </button>
      </div>

      {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}

      {tab === "grants" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search people or scope..."
                  className="w-64 rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-8 text-xs focus:border-[#3B66F5] focus:outline-none"
                />
              </div>
              <select
                value={scopeFilter}
                onChange={(e) => setScopeFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
              >
                <option value="">All scopes</option>
                <option value="vertical">Vertical</option>
                <option value="company">Company</option>
                <option value="project">Project</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as "active" | "all")}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
              >
                <option value="active">Active only</option>
                <option value="all">All status</option>
              </select>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                <tr>
                  <th className="px-5 py-3">Person</th>
                  <th className="px-5 py-3">Scope</th>
                  <th className="px-5 py-3">Data Sets</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Granted</th>
                  <th className="px-5 py-3">Expires</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredGrants.map((g) => {
                  const isSoon = Boolean(g.expires_at && new Date(g.expires_at).getTime() <= thirtyDays);
                  return (
                    <tr key={g.id} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-[#3B66F5]">
                            {getInitials(g.principal_name)}
                          </div>
                          <div>
                            <div className="text-xs font-semibold text-slate-900">{g.principal_name}</div>
                            {g.principal_email && <div className="text-[11px] text-slate-400">{g.principal_email}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-xs font-medium text-slate-800">{g.scope_name}</td>
                      <td className="px-5 py-3.5 text-xs text-slate-500">
                        {g.data_sets && g.data_sets.length > 0 ? g.data_sets.join(", ") : "All data sets"}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium capitalize text-emerald-700">
                          {(g.principal_role || g.source).replace("_", " ")}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-500">{formatDate(g.granted_at)}</td>
                      <td className={`px-5 py-3.5 text-xs ${isSoon ? "font-medium text-amber-600" : "text-slate-500"}`}>
                        {g.expires_at ? formatDate(g.expires_at) : "No expiry"}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {g.active && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/access/grants/${g.id}`, { method: "DELETE" });
                              await loadAll();
                            }}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Revoke grant"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredGrants.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-400">
                      No matching grants.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "requests" && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-5 py-3">Requester</th>
                <th className="px-5 py-3">Scope</th>
                <th className="px-5 py-3">Reason</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 text-xs font-semibold text-slate-900">{r.requester_name}</td>
                  <td className="px-5 py-3 text-xs text-slate-700">{r.scope_name}</td>
                  <td className="px-5 py-3 text-xs text-slate-600">{r.reason}</td>
                  <td className="px-5 py-3 text-xs capitalize text-slate-600">{r.status}</td>
                  <td className="px-5 py-3 text-right">
                    {r.status === "pending" && (
                      <div className="inline-flex gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/access/requests/${r.id}/approve`, { method: "POST", body: JSON.stringify({ note: "Approved" }) });
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/access/requests/${r.id}/decline`, { method: "POST", body: JSON.stringify({ note: "Declined" }) });
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"
                        >
                          <X className="h-3.5 w-3.5" />
                          Decline
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {requests.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-sm text-slate-400">
                    No access requests.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "handover" && (
        <form onSubmit={handleHandover} className="max-w-xl space-y-4 rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Hand over access</h2>
            <p className="text-xs text-slate-500">
              Transfer a leaver or team mover&apos;s active grants to a colleague (auto-expires after 90 days unless extended).
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Person leaving / moving</label>
              <select value={leaverId} onChange={(e) => setLeaverId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <option value="">Select user...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name || u.email}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Who takes over</label>
              <select value={takeoverId} onChange={(e) => setTakeoverId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <option value="">Select colleague...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name || u.email}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={movingTeams} onChange={(e) => setMovingTeams(e.target.checked)} />
            <span>Moving teams (keep account active; uncheck to deactivate from this agency & transfer file custodianship)</span>
          </label>
          <button type="submit" className="rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white">
            Execute Handover
          </button>
        </form>
      )}

      <p className="text-xs text-slate-400">Access is the sum of active grants. Hidden files and scopes are never shown.</p>

      {/* Grant Access Modal */}
      {grantModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreateGrant} className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Grant Access</h2>
              <button type="button" onClick={() => setGrantModalOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Select People</label>
              <div className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {users.map((u) => (
                  <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={selectedUsers.includes(u.id)}
                      onChange={(e) =>
                        setSelectedUsers((prev) => (e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)))
                      }
                    />
                    <span className="font-medium text-slate-800">{u.name || u.email}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Scope Level</label>
                <select
                  value={grantScopeType}
                  onChange={(e) => setGrantScopeType(e.target.value as "vertical" | "company" | "project")}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="vertical">Vertical</option>
                  <option value="company">Company</option>
                  <option value="project">Project</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Target</label>
                <select
                  value={grantScopeId}
                  onChange={(e) => setGrantScopeId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  {scopeOptions[grantScopeType].map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={grantDatasets}
                onChange={(e) => setGrantDatasets(e.target.value)}
                placeholder="Data sets (blank = all)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <input
                type="number"
                value={grantExpiryDays}
                onChange={(e) => setGrantExpiryDays(e.target.value)}
                placeholder="Expiry days (optional)"
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setGrantModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium">
                Cancel
              </button>
              <button type="submit" className="rounded-lg bg-[#3B66F5] px-4 py-2 text-xs font-semibold text-white">
                Save Grant
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
