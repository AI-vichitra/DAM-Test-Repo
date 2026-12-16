import React, { useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  Clock,
  FileText,
  FolderKanban,
  FolderTree,
  Home,
  KeyRound,
  Layers,
  LogOut,
  Menu,
  Search,
  Share2,
  Shield,
  Star,
  Tag,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { getInitials } from "../lib/api";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV: NavItem[] = [
  { to: "/home", label: "Home", icon: Home },
  { to: "/browse", label: "Browse", icon: FolderKanban },
  { to: "/recent", label: "Recent", icon: Clock },
  { to: "/favourites", label: "Favourites", icon: Star },
  { to: "/collections", label: "Collections", icon: Layers },
  { to: "/shared", label: "Shared", icon: Share2 },
  { to: "/trash", label: "Trash", icon: Trash2 },
];

const ADMIN_NAV: NavItem[] = [
  { to: "/admin/structure", label: "Structure", icon: FolderTree },
  { to: "/admin/users", label: "Users", icon: Users },
  { to: "/admin/access", label: "Access", icon: KeyRound },
  { to: "/admin/nomenclature", label: "Nomenclature", icon: Tag },
  { to: "/admin/audit", label: "Audit log", icon: FileText },
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const { me, agencies, switchAgency, logout } = useAuth();
  const navigate = useNavigate();
  const [globalSearch, setGlobalSearch] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);

  const role = me?.active_role || "";
  const isAdminOrHead = role === "admin" || role === "dept_head";
  const activeAgency = agencies.find((a) => a.org_id === me?.active_org_id);
  const displayName = me?.user.name || me?.user.email || "User";
  const initials = getInitials(displayName);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    navigate(q ? `/browse?q=${encodeURIComponent(q)}` : "/browse");
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#1E293B] text-slate-300">
      {/* Brand */}
      <div className="flex items-center justify-between px-5 py-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#3B66F5] text-base font-bold text-white shadow-sm">
            D
          </div>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-wide text-white">DAM</div>
            <div className="text-[10px] font-medium tracking-widest text-slate-400">WORKSPACE</div>
          </div>
        </div>
        <button
          type="button"
          className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-[#334155] text-white"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0 opacity-85" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}

        {isAdminOrHead && (
          <div className="pt-5">
            <div className="px-3 pb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Administration
            </div>
            <div className="space-y-1">
              {ADMIN_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                        isActive
                          ? "bg-[#334155] text-white"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0 opacity-85" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        )}

        <div className="pt-4">
          <NavLink
            to="/access-request"
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                isActive ? "bg-[#334155] text-white" : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`
            }
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" />
            <span>Request access</span>
          </NavLink>
        </div>
      </nav>

      {/* Bottom user footer */}
      <div className="border-t border-slate-700/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-800">
              {initials}
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">{displayName}</div>
              <div className="truncate text-[11px] text-slate-400 capitalize">
                {role ? role.replace("_", " ") : "No role"}
              </div>
            </div>
          </div>
          <button
            type="button"
            title="Sign out"
            onClick={async () => {
              await logout();
              navigate("/signin");
            }}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-60">{sidebarContent}</div>
          <div className="flex-1 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar matching mockup */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex flex-1 items-center gap-3">
            <button
              type="button"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <form onSubmit={handleSearchSubmit} className="relative w-full max-w-xl">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search files, companies, projects..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-4 pl-10 text-sm text-slate-800 placeholder:text-slate-400 focus:border-[#3B66F5] focus:bg-white focus:outline-none"
              />
            </form>
          </div>

          <div className="flex items-center gap-4">
            {agencies.length > 1 ? (
              <select
                value={me?.active_org_id || ""}
                onChange={(e) => void switchAgency(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-[#3B66F5] focus:outline-none"
              >
                {agencies.map((a) => (
                  <option key={a.org_id} value={a.org_id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-sm font-semibold text-slate-800">
                {activeAgency?.name || "Workspace"}
              </span>
            )}

            <button
              type="button"
              onClick={() => navigate("/superadmin")}
              className="hidden items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 sm:inline-flex"
              title="Super Admin Portal"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Superadmin</span>
            </button>

            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-[#3B66F5]">
              {initials}
            </div>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-7">{children}</main>
      </div>
    </div>
  );
}
