import React, { useCallback, useEffect, useState } from "react";
import { Check, FolderTree, Lock, Pencil, Plus, Tag, Trash2, Unlock, UserPlus, Users, X } from "lucide-react";
import { ApiError, apiFetch, formatDate, getInitials } from "../lib/api";
import type { AuditLogItem, OrgStructure, OrgUserItem, VocabularyItem } from "../lib/types";

export function AdminStructurePage() {
  const [structure, setStructure] = useState<OrgStructure | null>(null);
  const [vertName, setVertName] = useState("");
  const [vertKind, setVertKind] = useState("client_facing");
  const [compVertId, setCompVertId] = useState("");
  const [compName, setCompName] = useState("");
  const [projCompId, setProjCompId] = useState("");
  const [projName, setProjName] = useState("");
  const [projRestricted, setProjRestricted] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const s = await apiFetch<OrgStructure>("/api/orgs/structure");
    setStructure(s);
    if (!compVertId && s.verticals[0]) setCompVertId(s.verticals[0].id);
    const firstComp = s.verticals.flatMap((v) => v.companies)[0];
    if (!projCompId && firstComp) setProjCompId(firstComp.id);
  }, [compVertId, projCompId]);

  useEffect(() => {
    void load();
  }, [load]);

  const allCompanies = structure?.verticals.flatMap((v) => v.companies.map((c) => ({ ...c, vName: v.name }))) || [];

  const handleRenameCompany = async (compId: string, currentName: string) => {
    const next = window.prompt("Rename company (updates all file names under it automatically):", currentName);
    if (!next || next.trim() === currentName) return;
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<{ files_renamed: number }>(`/api/companies/${compId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: next.trim() }),
      });
      setMsg(`Renamed company. Updated ${res.files_renamed} filename(s).`);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Rename failed");
    }
  };

  const handleRenameProject = async (projId: string, currentName: string) => {
    const next = window.prompt("Rename project (updates all file names under it automatically):", currentName);
    if (!next || next.trim() === currentName) return;
    setErr("");
    setMsg("");
    try {
      const res = await apiFetch<{ files_renamed: number }>(`/api/projects/${projId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: next.trim() }),
      });
      setMsg(`Renamed project. Updated ${res.files_renamed} filename(s).`);
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Rename failed");
    }
  };

  const handleToggleRestricted = async (projId: string, currentRestricted: boolean) => {
    setErr("");
    try {
      await apiFetch(`/api/projects/${projId}`, {
        method: "PATCH",
        body: JSON.stringify({ restricted: !currentRestricted }),
      });
      await load();
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Failed to toggle restricted state");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <FolderTree className="h-6 w-6 text-[#3B66F5]" />
          Organization structure
        </h1>
        <p className="text-sm text-slate-500">Verticals ▸ Companies ▸ Projects (with auto-created data-set folders)</p>
      </div>
      {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setErr("");
            try {
              await apiFetch("/api/verticals", { method: "POST", body: JSON.stringify({ name: vertName, kind: vertKind }) });
              setVertName("");
              await load();
            } catch (error) {
              setErr(error instanceof ApiError ? error.message : "Failed");
            }
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="text-xs font-semibold text-slate-800">Add Vertical</div>
          <input type="text" required value={vertName} onChange={(e) => setVertName(e.target.value)} placeholder="e.g. Consumer Goods" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <select value={vertKind} onChange={(e) => setVertKind(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <option value="client_facing">Client-facing</option>
            <option value="hr">HR</option>
            <option value="finance">Finance</option>
            <option value="bd">Business Development</option>
          </select>
          <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-[#3B66F5] px-3 py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Create Vertical
          </button>
        </form>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setErr("");
            try {
              await apiFetch("/api/companies", { method: "POST", body: JSON.stringify({ vertical_id: compVertId, name: compName }) });
              setCompName("");
              await load();
            } catch (error) {
              setErr(error instanceof ApiError ? error.message : "Failed");
            }
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="text-xs font-semibold text-slate-800">Add Company</div>
          <select value={compVertId} onChange={(e) => setCompVertId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
            {(structure?.verticals || []).map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <input type="text" required value={compName} onChange={(e) => setCompName(e.target.value)} placeholder="e.g. M3M" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <button type="submit" disabled={!compVertId} className="inline-flex items-center gap-1 rounded-lg bg-[#3B66F5] px-3 py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Create Company
          </button>
        </form>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setErr("");
            try {
              await apiFetch("/api/projects", { method: "POST", body: JSON.stringify({ company_id: projCompId, name: projName, restricted: projRestricted }) });
              setProjName("");
              setProjRestricted(false);
              await load();
            } catch (error) {
              setErr(error instanceof ApiError ? error.message : "Failed");
            }
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="text-xs font-semibold text-slate-800">Add Project</div>
          <select value={projCompId} onChange={(e) => setProjCompId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
            {allCompanies.map((c) => (
              <option key={c.id} value={c.id}>{c.vName} / {c.name}</option>
            ))}
          </select>
          <input type="text" required value={projName} onChange={(e) => setProjName(e.target.value)} placeholder="e.g. Aurora" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={projRestricted} onChange={(e) => setProjRestricted(e.target.checked)} />
            <span>Restricted / NDA (blocks company &amp; vertical inheritance)</span>
          </label>
          <button type="submit" disabled={!projCompId} className="inline-flex items-center gap-1 rounded-lg bg-[#3B66F5] px-3 py-2 text-xs font-semibold text-white">
            <Plus className="h-3.5 w-3.5" /> Create Project
          </button>
        </form>
      </div>

      <div className="space-y-3">
        {(structure?.verticals || []).map((v) => (
          <div key={v.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold text-slate-900">{v.name}</div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600">{v.kind}</span>
                {v.companies.length === 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/verticals/${v.id}`, { method: "DELETE" });
                      await load();
                    }}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                    title="Delete empty vertical"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {v.companies.map((c) => (
                <div key={c.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-900">{c.name}</div>
                    <button
                      type="button"
                      onClick={() => void handleRenameCompany(c.id, c.name)}
                      className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700"
                      title="Rename company"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="mt-2 space-y-1">
                    {c.projects.map((p) => (
                      <div key={p.id} className="flex items-center justify-between rounded bg-white px-2.5 py-1 text-xs text-slate-700">
                        <span className="flex items-center gap-1">
                          {p.restricted && <Lock className="h-3 w-3 text-amber-600" />}
                          {p.name}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleToggleRestricted(p.id, p.restricted)}
                            className="rounded p-0.5 text-slate-400 hover:text-amber-600"
                            title={p.restricted ? "Remove NDA restriction" : "Mark Restricted / NDA"}
                          >
                            {p.restricted ? <Lock className="h-3 w-3 text-amber-600" /> : <Unlock className="h-3 w-3" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRenameProject(p.id, p.name)}
                            className="rounded p-0.5 text-slate-400 hover:text-slate-700"
                            title="Rename project"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {c.projects.length === 0 && <div className="text-[11px] text-slate-400">No projects</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface GroupRow {
  id: string;
  name: string;
  description: string;
  member_ids: string[];
}

export function AdminUsersPage() {
  const [users, setUsers] = useState<OrgUserItem[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [structure, setStructure] = useState<OrgStructure | null>(null);
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole] = useState("team_member");
  const [invScope, setInvScope] = useState("");
  const [groupName, setGroupName] = useState("");
  const [groupMemberPick, setGroupMemberPick] = useState<Record<string, string>>({});
  const [createdInv, setCreatedInv] = useState<{
    token: string;
    email: string;
    verification_code: string;
    email_sent?: boolean;
    email_error?: string | null;
  } | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const [uRes, gRes, sRes] = await Promise.all([
      apiFetch<OrgUserItem[]>("/api/users/list"),
      apiFetch<GroupRow[]>("/api/groups"),
      apiFetch<OrgStructure>("/api/orgs/structure"),
    ]);
    setUsers(uRes);
    setGroups(gRes);
    setStructure(sRes);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const scopeChoices = [
    ...(structure?.verticals.map((v) => ({ value: `vertical:${v.id}`, label: `Vertical: ${v.name}` })) || []),
    ...(structure?.verticals.flatMap((v) =>
      v.companies.map((c) => ({ value: `company:${c.id}`, label: `Company: ${c.name}` })),
    ) || []),
    ...(structure?.verticals.flatMap((v) =>
      v.companies.flatMap((c) =>
        c.projects.map((p) => ({ value: `project:${p.id}`, label: `Project: ${c.name} / ${p.name}` })),
      ),
    ) || []),
  ];

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    try {
      const grants = invScope
        ? [{ scope_type: invScope.split(":")[0], scope_id: invScope.split(":")[1] }]
        : [];
      const res = await apiFetch<{
        token: string;
        email: string;
        verification_code: string;
        email_sent?: boolean;
        email_error?: string | null;
      }>("/api/invites/create", {
        method: "POST",
        body: JSON.stringify({ email: invEmail, role: invRole, grants }),
      });
      setCreatedInv(res);
      setInvEmail("");
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Invite failed");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Users, Groups &amp; Invites</h1>
        <p className="text-sm text-slate-500">Invite team members with initial access, manage roles, and organize user groups</p>
      </div>
      {err && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{err}</div>}

      <form onSubmit={handleInvite} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4">
        <input
          type="email"
          required
          value={invEmail}
          onChange={(e) => setInvEmail(e.target.value)}
          placeholder="Invite email (e.g. tanu@agency.com)"
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
        />
        <select value={invRole} onChange={(e) => setInvRole(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <option value="team_member">Team Member</option>
          <option value="team_lead">Team Lead</option>
          <option value="dept_head">Department Head</option>
          <option value="intern">Intern</option>
          <option value="admin">Admin</option>
        </select>
        <select value={invScope} onChange={(e) => setInvScope(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <option value="">Initial scope (optional)</option>
          {scopeChoices.map((sc) => (
            <option key={sc.value} value={sc.value}>
              {sc.label}
            </option>
          ))}
        </select>
        <button type="submit" className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#3B66F5] px-4 py-2 text-sm font-semibold text-white">
          <UserPlus className="h-4 w-4" /> Send Invite
        </button>
      </form>

      {createdInv && (
        <div className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
          <div>
            Invite created for <strong>{createdInv.email}</strong> — Link:{" "}
            <code>
              {window.location.origin}/invite/{createdInv.token}
            </code>{" "}
            · Verification code: <code>{createdInv.verification_code}</code>
          </div>
          <div className="text-[11px] text-emerald-800">
            {createdInv.email_sent
              ? "Email dispatched via SMTP."
              : `Email not sent via SMTP (${createdInv.email_error || "dev mode"}) — share the link & code above.`}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-5 py-3">User</th>
              <th className="px-5 py-3">Function</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-50 text-[11px] font-semibold text-[#3B66F5]">
                      {getInitials(u.name || u.email)}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-900">{u.name || u.email}</div>
                      <div className="text-[11px] text-slate-400">{u.email}</div>
                    </div>
                  </div>
                </td>
                <td className="px-5 py-3 text-xs text-slate-600">{u.function_name || "—"}</td>
                <td className="px-5 py-3 text-xs">
                  <select
                    value={u.role}
                    onChange={async (e) => {
                      setErr("");
                      try {
                        await apiFetch(`/api/users/${u.id}/role`, {
                          method: "PUT",
                          body: JSON.stringify({ role: e.target.value }),
                        });
                        await load();
                      } catch (error) {
                        setErr(error instanceof ApiError ? error.message : "Role update failed");
                      }
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs capitalize text-slate-700"
                  >
                    <option value="intern">Intern</option>
                    <option value="team_member">Team member</option>
                    <option value="team_lead">Team lead</option>
                    <option value="dept_head">Dept head</option>
                    <option value="admin">Admin</option>
                  </select>
                </td>
                <td className="px-5 py-3 text-xs capitalize text-slate-600">{u.approval_status}</td>
                <td className="px-5 py-3 text-right">
                  {u.approval_status === "pending" && (
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/users/${u.id}/approve`, {
                            method: "POST",
                            body: JSON.stringify({ role: "team_member", grants: [] }),
                          });
                          await load();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/users/${u.id}/reject`, { method: "POST" });
                          await load();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Groups Section */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Users className="h-4 w-4 text-[#3B66F5]" />
            Groups
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!groupName.trim()) return;
              await apiFetch("/api/groups", { method: "POST", body: JSON.stringify({ name: groupName.trim() }) });
              setGroupName("");
              await load();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="e.g. Emaar India team"
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
            />
            <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white">
              Create Group
            </button>
          </form>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.id} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
              <div className="font-semibold text-slate-900">{g.name}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {g.member_ids.map((uid) => {
                  const u = users.find((x) => x.id === uid);
                  return (
                    <span key={uid} className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] text-slate-700">
                      {u?.name || u?.email || uid}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/groups/${g.id}/members/${uid}`, { method: "DELETE" });
                          await load();
                        }}
                        className="text-slate-400 hover:text-red-600"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-1.5">
                <select
                  value={groupMemberPick[g.id] || ""}
                  onChange={(e) => setGroupMemberPick((prev) => ({ ...prev, [g.id]: e.target.value }))}
                  className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px]"
                >
                  <option value="">Add member...</option>
                  {users
                    .filter((u) => u.approval_status === "active" && !g.member_ids.includes(u.id))
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name || u.email}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const uid = groupMemberPick[g.id];
                    if (!uid) return;
                    await apiFetch(`/api/groups/${g.id}/members`, { method: "POST", body: JSON.stringify({ user_id: uid }) });
                    await load();
                  }}
                  className="rounded bg-[#3B66F5] px-2.5 py-1 text-[11px] font-medium text-white"
                >
                  Add
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminNomenclaturePage() {
  const [template, setTemplate] = useState("{company}_{project}_{dataset}_{description}_v{version}");
  const [maxLen, setMaxLen] = useState(40);
  const [vocab, setVocab] = useState<VocabularyItem[]>([]);
  const [newVal, setNewVal] = useState("");
  const [newKind, setNewKind] = useState("client_facing");
  const [extLinksEnabled, setExtLinksEnabled] = useState(true);
  const [extMinRole, setExtMinRole] = useState("team_lead");
  const [trashDays, setTrashDays] = useState(30);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const [rules, voc, settings] = await Promise.all([
      apiFetch<{ vertical_id: string | null; template: string; max_description_len: number }[]>("/api/nomenclature"),
      apiFetch<VocabularyItem[]>("/api/vocabulary"),
      apiFetch<{ external_links_enabled: boolean; external_link_min_role: string; trash_retention_days: number }>("/api/orgs/settings"),
    ]);
    const def = rules.find((r) => !r.vertical_id) || rules[0];
    if (def) {
      setTemplate(def.template);
      setMaxLen(def.max_description_len);
    }
    setVocab(voc);
    setExtLinksEnabled(settings.external_links_enabled);
    setExtMinRole(settings.external_link_min_role);
    setTrashDays(settings.trash_retention_days);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
          <Tag className="h-6 w-6 text-[#3B66F5]" />
          Nomenclature, Data Sets &amp; Policies
        </h1>
        <p className="text-sm text-slate-500">Server-enforced naming pattern, managed data-set lists, and external link policy</p>
      </div>
      {msg && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await apiFetch("/api/nomenclature/default", {
              method: "PUT",
              body: JSON.stringify({ template, max_description_len: maxLen }),
            });
            setMsg("Default naming rule saved.");
            await load();
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="text-sm font-semibold text-slate-900">Default Naming Template</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <input type="text" value={template} onChange={(e) => setTemplate(e.target.value)} className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs" />
            <input type="number" value={maxLen} onChange={(e) => setMaxLen(Number(e.target.value))} className="rounded-lg border border-slate-200 px-3 py-2 text-xs" />
          </div>
          <button type="submit" className="rounded-lg bg-[#3B66F5] px-4 py-2 text-xs font-semibold text-white">Save Rule</button>
        </form>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await apiFetch("/api/orgs/settings", {
              method: "PUT",
              body: JSON.stringify({
                external_links_enabled: extLinksEnabled,
                external_link_min_role: extMinRole,
                trash_retention_days: trashDays,
              }),
            });
            setMsg("Workspace sharing & retention policies saved.");
            await load();
          }}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"
        >
          <div className="text-sm font-semibold text-slate-900">Workspace Sharing &amp; Trash Policy</div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={extLinksEnabled} onChange={(e) => setExtLinksEnabled(e.target.checked)} />
            <span>Allow external share links</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Min role for external links</label>
              <select value={extMinRole} onChange={(e) => setExtMinRole(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
                <option value="team_member">Team Member+</option>
                <option value="team_lead">Team Lead+</option>
                <option value="dept_head">Dept Head+</option>
                <option value="admin">Admin only</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Trash retention (days)</label>
              <input type="number" min={1} max={365} value={trashDays} onChange={(e) => setTrashDays(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
            </div>
          </div>
          <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white">Save Policy</button>
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900">Managed Data Sets</h2>
          <div className="flex gap-2">
            <select value={newKind} onChange={(e) => setNewKind(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs">
              <option value="client_facing">Client-facing</option>
              <option value="hr">HR</option>
              <option value="finance">Finance</option>
              <option value="bd">BD</option>
            </select>
            <input type="text" value={newVal} onChange={(e) => setNewVal(e.target.value)} placeholder="New data set..." className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs" />
            <button
              type="button"
              onClick={async () => {
                if (!newVal.trim()) return;
                await apiFetch("/api/vocabulary", {
                  method: "PUT",
                  body: JSON.stringify({ items: [{ department_kind: newKind, value: newVal.trim(), label: newVal.trim(), sort_order: vocab.length, active: true }] }),
                });
                setNewVal("");
                await load();
              }}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
            >
              Add
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {vocab.map((v) => (
            <span key={v.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
              <span className="font-semibold">{v.label}</span> <span className="text-slate-400">({v.department_kind})</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminAuditPage() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState("");

  useEffect(() => {
    const q = actionFilter ? `?action=${encodeURIComponent(actionFilter)}` : "";
    apiFetch<AuditLogItem[]>(`/api/audit/logs${q}`).then(setLogs).catch(() => {});
  }, [actionFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Audit log</h1>
          <p className="text-sm text-slate-500">Immutable record of uploads, previews, downloads, shares, deletes, and access grants</p>
        </div>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
        >
          <option value="">All actions</option>
          <option value="upload">upload</option>
          <option value="upload_version">upload_version</option>
          <option value="preview">preview</option>
          <option value="download">download</option>
          <option value="share">share</option>
          <option value="share_link_create">share_link_create</option>
          <option value="grant">grant</option>
          <option value="revoke">revoke</option>
          <option value="delete">delete</option>
          <option value="restore">restore</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
            <tr>
              <th className="px-5 py-3">When</th>
              <th className="px-5 py-3">Actor</th>
              <th className="px-5 py-3">Action</th>
              <th className="px-5 py-3">Resource</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="px-5 py-3 text-xs text-slate-500">{formatDate(l.created_at)}</td>
                <td className="px-5 py-3 text-xs font-medium text-slate-800">{l.actor_name}</td>
                <td className="px-5 py-3">
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] text-slate-700">
                    {l.action}
                  </span>
                </td>
                <td className="px-5 py-3 text-xs text-slate-600">{l.resource_name || l.resource_id || l.resource_type}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr>
                <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-400">
                  No audit events found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
