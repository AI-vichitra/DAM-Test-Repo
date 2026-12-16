import React, { useState } from "react";
import { Clock, LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ApiError, apiFetch } from "../lib/api";

export function PendingPage() {
  const { me, refreshMe, logout } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState(me?.user.name || "");
  const [functionName, setFunctionName] = useState(me?.user.function_name || "Creative");
  const [orgId, setOrgId] = useState("");
  const [inviteToken, setInviteToken] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setMsg("");
    try {
      await apiFetch("/api/auth/complete-profile", {
        method: "POST",
        body: JSON.stringify({ name, function_name: functionName, org_id: orgId.trim() || null }),
      });
      await refreshMe();
      setMsg("Profile saved. Your request is pending review by an organization admin or department head.");
    } catch (error) {
      setErr(error instanceof ApiError ? error.message : "Failed to submit profile");
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Account Pending Access</h1>
              <p className="text-xs text-slate-500">
                Signed in as {me?.user.email}. No workspace data is visible until your role and access are assigned.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate("/signin");
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>

        {err && <div className="mt-4 rounded-lg bg-red-50 p-3 text-xs text-red-700">{err}</div>}
        {msg && <div className="mt-4 rounded-lg bg-blue-50 p-3 text-xs text-blue-700">{msg}</div>}

        <form onSubmit={handleSubmitProfile} className="mt-6 space-y-3">
          <h2 className="text-sm font-semibold text-slate-800">Complete Profile / Request to Join Agency</h2>
          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              value={functionName}
              onChange={(e) => setFunctionName(e.target.value)}
              placeholder="Function (Creative, CS, HR)"
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
          <input
            type="text"
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            placeholder="Agency / Organization ID (if joining an existing workspace)"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-[#3B66F5] py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Save & Request Approval
          </button>
        </form>

        <div className="mt-6 border-t border-slate-200 pt-5">
          <h2 className="text-sm font-semibold text-slate-800">Have an Invitation Token?</h2>
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={inviteToken}
              onChange={(e) => setInviteToken(e.target.value)}
              placeholder="Paste invite token..."
              className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={() => inviteToken.trim() && navigate(`/invite/${encodeURIComponent(inviteToken.trim())}`)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Open Invite
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
