<script setup lang="ts">
import { computed } from "vue";
import { useRole } from "~/composables/useRole";

const { isAdmin, isDeptHead, canApproveUsers, canEditNomenclature, orgType, roleLabel } = useRole();

interface PrivilegeCard {
  title: string;
  description: string;
  icon: string;
  to: string;
  scope: string;
  visible: boolean;
}

const privilegeCards = computed<PrivilegeCard[]>(() =>
  [
    {
      title: "Org Settings & Access",
      description: "Configure organization name, role-based file permission defaults, and department matrix overrides.",
      icon: "lucide:settings",
      to: "/admin/settings",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "User Access Control",
      description: "Assign per-user permission overrides (Allow / Deny / Inherit) and cross-department visibility grants.",
      icon: "lucide:shield-alert",
      to: "/admin/access-control",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "User Approvals",
      description: "Review pending join requests, approve or reject members, and review folder creation requests.",
      icon: "lucide:users",
      to: "/admin",
      scope: "Admin & Approvals",
      visible: canApproveUsers.value,
    },
    {
      title: "DAM Structure",
      description: "Manage the organization hierarchy used by the DAM workspace: verticals, companies, projects, and datasets.",
      icon: "lucide:network",
      to: "/admin/hierarchy",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Dataset Vocabulary",
      description: "Manage the standard dataset folders automatically created under companies and projects.",
      icon: "lucide:tags",
      to: "/admin/dataset-vocabulary",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Sharing Groups",
      description: "Create reusable groups of active organization members for internal file, folder, and collection shares.",
      icon: "lucide:users-round",
      to: "/admin/asset-groups",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Organization Audit Log",
      description: "Review organization-wide hierarchy, asset, collection, and sharing events.",
      icon: "lucide:history",
      to: "/admin/audit-log",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Department Hierarchy",
      description: "Create, nest, and organize client departments and structural workspace teams.",
      icon: "lucide:network",
      to: "/admin/departments",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Client Folders",
      description: "Provision standardized root templates (Clients, Onboarding, Projects, Finance, HR) and client subfolders.",
      icon: "lucide:briefcase",
      to: "/admin/template-folders",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Nomenclature Rules",
      description: "Define file and folder naming conventions, required segments, and allowed file extensions per department.",
      icon: "lucide:tag",
      to: "/admin/nomenclature",
      scope: "Admin & Dept Head",
      visible: canEditNomenclature.value,
    },
    {
      title: "Department Dashboard",
      description: "Manage department team leads, inspect department metrics, and configure department-level controls.",
      icon: "lucide:layout-dashboard",
      to: "/dept-head",
      scope: "Admin & Dept Head",
      visible: isAdmin.value || isDeptHead.value,
    },
    {
      title: "Failed Jobs (DLQ)",
      description: "Inspect Dead Letter Queue ingestion failures, error stages, and retry or dismiss failed assets.",
      icon: "lucide:alert-octagon",
      to: "/admin/dlq",
      scope: "Organization Admin",
      visible: isAdmin.value,
    },
    {
      title: "Google Drive Requests",
      description: "Review and approve pending Google Drive storage connection requests for this workspace.",
      icon: "lucide:cloud",
      to: "/admin/gdrive-requests",
      scope: "Organization Admin",
      visible: isAdmin.value && orgType.value === "gdrive",
    },
  ].filter((card) => card.visible),
);
</script>

<template>
  <AppMain
    title="Governance & Admin"
    description="Central console for organization access policies, member approvals, department structure, nomenclature, and pipeline operations."
    icon="lucide:shield-cog"
  >
    <template #actions>
      <span
        v-if="roleLabel"
        class="inline-flex items-center gap-1.5 rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] px-3 py-1.5 text-xs font-semibold text-[var(--dam-ink)]"
      >
        <Icon name="lucide:shield-check" class="size-3.5 text-primary-500" />
        {{ roleLabel }}
      </span>
    </template>

    <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      <NuxtLink
        v-for="card in privilegeCards"
        :key="card.to"
        :to="card.to"
        class="group flex flex-col justify-between gap-4 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] p-5 shadow-[var(--dam-shadow-soft)] transition duration-150 hover:border-primary-500/40 hover:bg-[var(--dam-panel-raised)]"
      >
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-3">
            <span class="flex size-10 items-center justify-center rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-raised)] text-[var(--dam-muted)] transition group-hover:border-primary-500/30 group-hover:bg-primary-500/10 group-hover:text-primary-500">
              <Icon :name="card.icon" class="size-5" />
            </span>
            <span class="rounded-full border border-[var(--dam-line)] bg-[var(--dam-panel)] px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--dam-muted)]">
              {{ card.scope }}
            </span>
          </div>

          <div>
            <h2 class="text-base font-bold text-[var(--dam-ink)] group-hover:text-primary-500 transition">
              {{ card.title }}
            </h2>
            <p class="mt-1 text-xs leading-relaxed text-[var(--dam-muted)]">
              {{ card.description }}
            </p>
          </div>
        </div>

        <div class="flex items-center justify-between border-t border-[var(--dam-line)]/60 pt-3 text-xs font-semibold text-primary-500">
          <span>Open</span>
          <Icon name="lucide:arrow-right" class="size-4 transition-transform group-hover:translate-x-0.5" />
        </div>
      </NuxtLink>
    </div>
  </AppMain>
</template>
