import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LayoutShell } from "./components/LayoutShell";
import { SignInPage } from "./pages/SignInPage";
import { LandingPage } from "./pages/LandingPage";
import { InviteAcceptPage } from "./pages/InviteAcceptPage";
import { PendingPage } from "./pages/PendingPage";
import { SuperAdminPage } from "./pages/SuperAdminPage";
import { BrowsePage } from "./pages/BrowsePage";
// Member-facing pages remain in MemberViews.tsx for later, but are disabled in the admin-only release.
import { AdminAccessPage } from "./pages/AdminAccessPage";
import {
  AdminAuditPage,
  AdminNomenclaturePage,
  AdminStructurePage,
  AdminUsersPage,
} from "./pages/AdminPages";

const queryClient = new QueryClient();

function ProtectedWorkspace({ children }: { children: React.ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-sm text-slate-500">
        Loading workspace...
      </div>
    );
  }
  if (!me) {
    return <Navigate to="/signin" replace />;
  }
  if (!me.active_org_id || me.active_approval_status !== "active") {
    return <Navigate to="/pending" replace />;
  }
  if (me.active_role !== "admin") {
    return <Navigate to="/signin" replace />;
  }
  return <LayoutShell>{children}</LayoutShell>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/signin" element={<SignInPage />} />
            <Route path="/invite/:token" element={<InviteAcceptPage />} />
            <Route path="/pending" element={<PendingPage />} />
            <Route path="/superadmin" element={<SuperAdminPage />} />
            <Route path="/browse" element={<ProtectedWorkspace><BrowsePage /></ProtectedWorkspace>} />
            {/* Member/team roles and their routes are intentionally deferred. Keep their pages reusable. */}
            <Route path="/admin/structure" element={<ProtectedWorkspace><AdminStructurePage /></ProtectedWorkspace>} />
            <Route path="/admin/users" element={<ProtectedWorkspace><AdminUsersPage /></ProtectedWorkspace>} />
            <Route path="/admin/access" element={<ProtectedWorkspace><AdminAccessPage /></ProtectedWorkspace>} />
            <Route path="/admin/nomenclature" element={<ProtectedWorkspace><AdminNomenclaturePage /></ProtectedWorkspace>} />
            <Route path="/admin/audit" element={<ProtectedWorkspace><AdminAuditPage /></ProtectedWorkspace>} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
