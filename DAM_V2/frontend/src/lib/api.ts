export class ApiError extends Error {
  status: number;
  data: unknown;

  constructor(status: number, message: string, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const TOKEN_KEY = "dam_v2_token";
const ORG_KEY = "dam_v2_org_id";
const SUPERADMIN_TOKEN_KEY = "dam_v2_superadmin_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredSession(token: string | null, orgId?: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
  if (orgId !== undefined) {
    if (orgId) localStorage.setItem(ORG_KEY, orgId);
    else localStorage.removeItem(ORG_KEY);
  }
}

export function getStoredOrgId(): string | null {
  return localStorage.getItem(ORG_KEY);
}

export function getSuperadminToken(): string | null {
  return localStorage.getItem(SUPERADMIN_TOKEN_KEY);
}

export function setSuperadminToken(token: string | null) {
  if (token) localStorage.setItem(SUPERADMIN_TOKEN_KEY, token);
  else localStorage.removeItem(SUPERADMIN_TOKEN_KEY);
}

function extractMessage(data: unknown, fallback: string): string {
  if (typeof data === "object" && data !== null && "detail" in data) {
    const d = (data as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (typeof d === "object" && d !== null && "message" in d) {
      return String((d as { message: unknown }).message);
    }
    return JSON.stringify(d);
  }
  return fallback;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { superadmin?: boolean } = {},
): Promise<T> {
  const { superadmin, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  const token = superadmin ? getSuperadminToken() : getStoredToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const orgId = getStoredOrgId();
  if (!superadmin && orgId && !headers.has("X-Org-Id")) {
    headers.set("X-Org-Id", orgId);
  }
  if (!(rest.body instanceof FormData) && rest.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const resp = await fetch(path, { ...rest, headers, credentials: "include" });
  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!resp.ok) {
    throw new ApiError(resp.status, extractMessage(data, resp.statusText), data);
  }
  return data as T;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function parseApiDate(iso: string): Date {
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  return new Date(hasTimezone ? iso : `${iso}Z`);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = parseApiDate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = parseApiDate(iso);
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 172800) return "Yesterday";
  return formatDate(iso);
}

export function getInitials(nameOrEmail: string): string {
  const clean = (nameOrEmail || "?").trim();
  const parts = clean.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}
