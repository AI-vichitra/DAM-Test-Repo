<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { useRole } from "~/composables/useRole";
import { useDamToast as useToast } from "~/composables/useToast";
import { FILE_PERMISSION_KEYS, resolvePermission } from "~~/shared/utils/access-control";
import { getRoleLabel } from "~~/shared/constants/roles";

const { isAdmin } = useRole();
const toast = useToast();

interface OrgUser {
  id: string;
  name: string;
  email: string;
  avatar?: string | null;
  role: string;
  departmentId: string | null;
  status: string;
  approvalStatus: string;
}

interface Department {
  id: string;
  name: string;
  parentId: string | null;
}

const PERMISSION_META: Record<string, { label: string; desc: string }> = {
  canView: { label: "View Assets", desc: "Browse folders and open previews" },
  canDownload: { label: "Download Files", desc: "Download originals and renditions" },
  canUpload: { label: "Upload Assets", desc: "Upload files and copy items" },
  canCreateFolder: { label: "Create Folders", desc: "Create or request folders" },
  canRename: { label: "Rename & Move", desc: "Rename or reorganize items" },
  canDelete: { label: "Delete & Restore", desc: "Move assets to trash or purge" },
  canShare: { label: "Share & Publish", desc: "Share with collaborators or publish links" },
  canEditMetadata: { label: "Edit Metadata", desc: "Modify custom tags and fields" },
  canUseRag: { label: "Smart AI / RAG", desc: "Index documents into Pinecone RAG" },
};

const loading = ref(true);
const saving = ref(false);
const searchQuery = ref("");

const users = ref<OrgUser[]>([]);
const departments = ref<Department[]>([]);
const rolePermissions = ref<any[]>([]);
const overrides = ref<any[]>([]);
const grants = ref<any[]>([]);

const selectedUserId = ref<string | null>(null);
const editPermissions = ref<Record<string, boolean | null>>({});
const editAllDeptAccess = ref(false);
const editDeptIds = ref<string[]>([]);

const loadData = async () => {
  loading.value = true;
  try {
    const res = await $fetch<any>("/api/admin/access-control");
    users.value = (res.users || []).filter((u: OrgUser) => u.role !== "admin");
    departments.value = res.departments || [];
    rolePermissions.value = res.rolePermissions || [];
    overrides.value = res.overrides || [];
    grants.value = res.grants || [];

    if (!selectedUserId.value || !users.value.some((u) => u.id === selectedUserId.value)) {
      selectedUserId.value = users.value[0]?.id || null;
    }
    syncFormForSelected();
  } catch (e: any) {
    toast.add({
      title: e?.data?.message || "Failed to load access control policy",
      color: "error",
    });
  } finally {
    loading.value = false;
  }
};

const selectedUser = computed(() =>
  users.value.find((u) => u.id === selectedUserId.value) || null,
);

const syncFormForSelected = () => {
  const u = selectedUser.value;
  if (!u) return;

  const userOverride = overrides.value.find((o: any) => o.userId === u.id);
  const perms: Record<string, boolean | null> = {};
  for (const key of FILE_PERMISSION_KEYS) {
    const val = userOverride?.[key];
    perms[key] = typeof val === "boolean" ? val : null;
  }
  editPermissions.value = perms;
  editAllDeptAccess.value = !!userOverride?.allDepartmentAccess;
  editDeptIds.value = grants.value
    .filter((g: any) => g.userId === u.id && g.departmentId !== u.departmentId)
    .map((g: any) => g.departmentId);
};

const selectUser = (userId: string) => {
  selectedUserId.value = userId;
  syncFormForSelected();
};

const filteredUsers = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return users.value;
  return users.value.filter(
    (u) =>
      u.name?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.role?.toLowerCase().includes(q),
  );
});

const getRoleDefaultForUser = (user: OrgUser, key: string): boolean => {
  const roleMatches = (permRole: string, userRole: string) =>
    permRole === userRole ||
    (userRole === "intern" && permRole === "guest") ||
    (userRole === "guest" && permRole === "intern");
  const deptRole = rolePermissions.value.find(
    (p: any) => roleMatches(p.role, user.role) && p.departmentId === user.departmentId,
  );
  const globalRole = rolePermissions.value.find(
    (p: any) => roleMatches(p.role, user.role) && p.departmentId === "global",
  );
  return resolvePermission({
    isAdmin: false,
    departmentRole: deptRole?.[key],
    globalRole: globalRole?.[key],
  });
};

const getDepartmentName = (deptId: string | null) => {
  if (!deptId) return "Unassigned";
  return departments.value.find((d) => d.id === deptId)?.name || deptId;
};

const getUserOverrideSummary = (userId: string) => {
  const ov = overrides.value.find((o: any) => o.userId === userId);
  const userGrants = grants.value.filter((g: any) => g.userId === userId);
  const permCount = ov
    ? FILE_PERMISSION_KEYS.filter((k) => typeof ov[k] === "boolean").length
    : 0;
  return {
    permCount,
    deptCount: ov?.allDepartmentAccess ? "All" : String(userGrants.length),
  };
};

const toggleDepartmentGrant = (deptId: string) => {
  if (editDeptIds.value.includes(deptId)) {
    editDeptIds.value = editDeptIds.value.filter((id) => id !== deptId);
  } else {
    editDeptIds.value = [...editDeptIds.value, deptId];
  }
};

const resetOverrides = () => {
  const reset: Record<string, boolean | null> = {};
  for (const key of FILE_PERMISSION_KEYS) {
    reset[key] = null;
  }
  editPermissions.value = reset;
  editAllDeptAccess.value = false;
  editDeptIds.value = [];
};

const savePolicy = async () => {
  if (!selectedUser.value) return;
  saving.value = true;
  try {
    await $fetch("/api/admin/access-control", {
      method: "PUT",
      body: {
        userId: selectedUser.value.id,
        permissions: editPermissions.value,
        allDepartmentAccess: editAllDeptAccess.value,
        departmentIds: editDeptIds.value,
      },
    });
    toast.add({
      title: `Saved access policy for ${selectedUser.value.name}`,
      color: "success",
    });
    await loadData();
  } catch (e: any) {
    toast.add({
      title: e?.data?.message || "Failed to save access control policy",
      color: "error",
    });
  } finally {
    saving.value = false;
  }
};

onMounted(() => {
  if (import.meta.client && !isAdmin.value) {
    navigateTo("/");
    return;
  }
  loadData();
});
</script>

<template>
  <AppMain
    title="Granular User Access Control"
    description="Configure per-user permission overrides and cross-department visibility grants on top of organization role defaults."
    icon="lucide:shield-alert"
  >
    <div class="w-full">
      <div
        v-if="loading"
        class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-12 text-center text-sm text-[var(--dam-muted)]"
      >
        <Icon name="lucide:loader-2" class="size-6 animate-spin mx-auto mb-3 text-indigo-500" />
        Loading user access policies...
      </div>

      <div
        v-else-if="users.length === 0"
        class="rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-12 text-center space-y-2"
      >
        <Icon name="lucide:users" class="size-10 mx-auto text-[var(--dam-muted)]" />
        <p class="text-base font-bold text-[var(--dam-ink)]">No Non-Admin Members Found</p>
        <p class="text-xs text-[var(--dam-muted)]">
          Administrators always retain full organization access. Invite or approve members to configure per-user overrides.
        </p>
      </div>

      <div v-else class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- Member List -->
        <aside class="lg:col-span-4 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-4 space-y-3">
          <div class="relative">
            <Icon name="lucide:search" class="size-4 text-[var(--dam-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Search members..."
              class="w-full rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] pl-9 pr-3 py-2 text-xs text-[var(--dam-ink)] placeholder:text-[var(--dam-muted)] focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div class="space-y-1.5 max-h-[540px] overflow-y-auto pr-1">
            <button
              v-for="u in filteredUsers"
              :key="u.id"
              type="button"
              @click="selectUser(u.id)"
              :class="[
                'w-full text-left rounded-xl border px-3 py-2.5 transition cursor-pointer',
                selectedUserId === u.id
                  ? 'border-indigo-500/50 bg-indigo-500/10'
                  : 'border-transparent hover:border-[var(--dam-line)] hover:bg-[var(--dam-panel-raised)]',
              ]"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-sm text-[var(--dam-ink)] truncate">{{ u.name }}</span>
                <span class="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-[var(--dam-panel-raised)] border border-[var(--dam-line)] text-[var(--dam-muted)]">
                  {{ getRoleLabel(u.role) }}
                </span>
              </div>
              <p class="text-xs text-[var(--dam-muted)] truncate">{{ u.email }}</p>
              <div class="mt-1.5 flex items-center gap-2 text-[10px] text-[var(--dam-muted)]">
                <span>Dept: {{ getDepartmentName(u.departmentId) }}</span>
                <span v-if="getUserOverrideSummary(u.id).permCount > 0" class="text-indigo-500 font-semibold">
                  • {{ getUserOverrideSummary(u.id).permCount }} override(s)
                </span>
              </div>
            </button>
          </div>
        </aside>

        <!-- Selected User Policy Editor -->
        <section
          v-if="selectedUser"
          class="lg:col-span-8 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-6 space-y-6"
        >
          <div class="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--dam-line)] pb-4">
            <div>
              <h2 class="text-lg font-bold text-[var(--dam-ink)]">{{ selectedUser.name }}</h2>
              <p class="text-xs text-[var(--dam-muted)]">
                {{ selectedUser.email }} • {{ getRoleLabel(selectedUser.role) }} • Home: {{ getDepartmentName(selectedUser.departmentId) }}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                @click="resetOverrides"
                class="rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-3 py-2 text-xs font-semibold text-[var(--dam-ink-muted)] hover:text-[var(--dam-ink)] transition cursor-pointer"
              >
                Reset Overrides
              </button>
              <button
                type="button"
                @click="savePolicy"
                :disabled="saving"
                class="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 transition cursor-pointer disabled:opacity-50"
              >
                <Icon v-if="saving" name="lucide:loader-2" class="size-3.5 animate-spin" />
                Save Access Policy
              </button>
            </div>
          </div>

          <!-- Per-User Permission Overrides -->
          <div class="space-y-3">
            <h3 class="text-xs font-bold uppercase tracking-wider text-[var(--dam-muted)]">
              File &amp; Workspace Permissions
            </h3>
            <div class="divide-y divide-[var(--dam-line)] border border-[var(--dam-line)] rounded-xl overflow-hidden">
              <div
                v-for="key in FILE_PERMISSION_KEYS"
                :key="key"
                class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[var(--dam-panel)]"
              >
                <div>
                  <p class="text-sm font-semibold text-[var(--dam-ink)]">
                    {{ PERMISSION_META[key]?.label || key }}
                  </p>
                  <p class="text-xs text-[var(--dam-muted)]">
                    {{ PERMISSION_META[key]?.desc }} • Role default:
                    <strong :class="getRoleDefaultForUser(selectedUser, key) ? 'text-emerald-500' : 'text-rose-500'">
                      {{ getRoleDefaultForUser(selectedUser, key) ? "Allow" : "Deny" }}
                    </strong>
                  </p>
                </div>

                <div class="inline-flex rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-1 shrink-0">
                  <button
                    type="button"
                    @click="editPermissions[key] = null"
                    :class="[
                      'px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer',
                      editPermissions[key] === null
                        ? 'bg-indigo-600 text-white'
                        : 'text-[var(--dam-muted)] hover:text-[var(--dam-ink)]',
                    ]"
                  >
                    Inherit
                  </button>
                  <button
                    type="button"
                    @click="editPermissions[key] = true"
                    :class="[
                      'px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer',
                      editPermissions[key] === true
                        ? 'bg-emerald-600 text-white'
                        : 'text-[var(--dam-muted)] hover:text-[var(--dam-ink)]',
                    ]"
                  >
                    Allow
                  </button>
                  <button
                    type="button"
                    @click="editPermissions[key] = false"
                    :class="[
                      'px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer',
                      editPermissions[key] === false
                        ? 'bg-rose-600 text-white'
                        : 'text-[var(--dam-muted)] hover:text-[var(--dam-ink)]',
                    ]"
                  >
                    Deny
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Cross-Department Visibility Grants -->
          <div class="space-y-3">
            <div class="flex items-center justify-between gap-4">
              <div>
                <h3 class="text-xs font-bold uppercase tracking-wider text-[var(--dam-muted)]">
                  Department Access Scope
                </h3>
                <p class="text-xs text-[var(--dam-muted)] mt-0.5">
                  Grant visibility into additional organization departments beyond their home department.
                </p>
              </div>
              <label class="inline-flex items-center gap-2 text-xs font-semibold text-[var(--dam-ink)] cursor-pointer select-none">
                <input
                  v-model="editAllDeptAccess"
                  type="checkbox"
                  class="rounded border-[var(--dam-line)] text-indigo-600 focus:ring-indigo-500"
                />
                All Departments Access
              </label>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label
                v-for="dept in departments"
                :key="dept.id"
                class="flex items-center justify-between gap-2 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel)] px-3.5 py-2.5 text-xs"
                :class="editAllDeptAccess || dept.id === selectedUser.departmentId ? 'opacity-75' : 'cursor-pointer hover:border-indigo-500/40'"
              >
                <span class="font-medium text-[var(--dam-ink)] truncate">{{ dept.name }}</span>
                <span v-if="dept.id === selectedUser.departmentId" class="text-[10px] font-bold uppercase text-indigo-500">
                  Home
                </span>
                <input
                  v-else
                  type="checkbox"
                  :checked="editAllDeptAccess || editDeptIds.includes(dept.id)"
                  :disabled="editAllDeptAccess"
                  @change="toggleDepartmentGrant(dept.id)"
                  class="rounded border-[var(--dam-line)] text-indigo-600 focus:ring-indigo-500"
                />
              </label>
            </div>
          </div>
        </section>
      </div>
    </div>
  </AppMain>
</template>
