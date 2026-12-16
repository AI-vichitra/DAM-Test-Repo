import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch, getStoredToken, setStoredSession } from "../lib/api";
import type { MeResponse, MyAgency } from "../lib/types";

interface AuthContextValue {
  me: MeResponse | null;
  agencies: MyAgency[];
  loading: boolean;
  refreshMe: () => Promise<void>;
  switchAgency: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [agencies, setAgencies] = useState<MyAgency[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshMe = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setMe(null);
      setAgencies([]);
      setLoading(false);
      return;
    }
    try {
      const [meData, agencyData] = await Promise.all([
        apiFetch<MeResponse>("/api/auth/me"),
        apiFetch<MyAgency[]>("/api/orgs/my-agencies"),
      ]);
      setMe(meData);
      setAgencies(agencyData);
      if (meData.active_org_id) {
        setStoredSession(token, meData.active_org_id);
      }
    } catch {
      setStoredSession(null, null);
      setMe(null);
      setAgencies([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const switchAgency = useCallback(
    async (orgId: string) => {
      const token = getStoredToken();
      setStoredSession(token, orgId);
      await refreshMe();
    },
    [refreshMe],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Ignore logout network error
    }
    setStoredSession(null, null);
    setMe(null);
    setAgencies([]);
  }, []);

  return (
    <AuthContext.Provider value={{ me, agencies, loading, refreshMe, switchAgency, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
