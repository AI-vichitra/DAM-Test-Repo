import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { LayoutShell } from "./components/LayoutShell";
import { SignInPage } from "./pages/SignInPage";
import { InviteAcceptPage } from "./pages/InviteAcceptPage";
import { PendingPage } from "./pages/PendingPage";
import { SuperAdminPage } from "./pages/SuperAdminPage";
import { BrowsePage } from "./pages/BrowsePage";
import {
  AccessRequestPage,
  CollectionsPage,
  FavouritesPage,
  HomePage,
  PublicSharePage,
  RecentPage,
  SharedPage,
  TrashPage,
} from "./pages/MemberViews";
import { AdminAccessPage } from "./pages/AdminAccessPage";
import {
  AdminAuditPage,
  AdminNomenclaturePage,
  AdminStructurePage,
  AdminUsersPage,
} from "./pages/AdminPages";

const queryClient = new QueryClient();

function ProtectedWorkspace({ children, requireAdmin, requireOrgAdmin }: { children: React.ReactNode; requireAdmin?: boolean; requireOrgAdmin?: boolean }) {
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
  if (requireAdmin && me.active_role !== "admin" && me.active_role !== "dept_head") {
    return <Navigate to="/browse" replace />;
  }
  if (requireOrgAdmin && me.active_role !== "admin") {
    return <Navigate to="/browse" replace />;
  }
  return <LayoutShell>{children}</LayoutShell>;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/signin" element={<SignInPage />} />
            <Route path="/invite/:token" element={<InviteAcceptPage />} />
            <Route path="/pending" element={<PendingPage />} />
            <Route path="/superadmin" element={<SuperAdminPage />} />
            <Route path="/share/:token" element={<PublicSharePage />} />

            <Route path="/home" element={<ProtectedWorkspace><HomePage /></ProtectedWorkspace>} />
            <Route path="/browse" element={<ProtectedWorkspace><BrowsePage /></ProtectedWorkspace>} />
            <Route path="/recent" element={<ProtectedWorkspace><RecentPage /></ProtectedWorkspace>} />
            <Route path="/favourites" element={<ProtectedWorkspace><FavouritesPage /></ProtectedWorkspace>} />
            <Route path="/collections" element={<ProtectedWorkspace><CollectionsPage /></ProtectedWorkspace>} />
            <Route path="/shared" element={<ProtectedWorkspace><SharedPage /></ProtectedWorkspace>} />
            <Route path="/trash" element={<ProtectedWorkspace><TrashPage /></ProtectedWorkspace>} />
            <Route path="/access-request" element={<ProtectedWorkspace><AccessRequestPage /></ProtectedWorkspace>} />

            <Route path="/admin/structure" element={<ProtectedWorkspace requireOrgAdmin><AdminStructurePage /></ProtectedWorkspace>} />
            <Route path="/admin/users" element={<ProtectedWorkspace requireOrgAdmin><AdminUsersPage /></ProtectedWorkspace>} />
            <Route path="/admin/access" element={<ProtectedWorkspace requireAdmin><AdminAccessPage /></ProtectedWorkspace>} />
            <Route path="/admin/nomenclature" element={<ProtectedWorkspace requireOrgAdmin><AdminNomenclaturePage /></ProtectedWorkspace>} />
            <Route path="/admin/audit" element={<ProtectedWorkspace requireOrgAdmin><AdminAuditPage /></ProtectedWorkspace>} />

            <Route path="*" element={<Navigate to="/browse" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
