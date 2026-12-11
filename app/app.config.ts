import { authConfig } from "./auth.config";

export default defineAppConfig({
  auth: { ...authConfig },
  // https://ui3.nuxt.dev/getting-started/theme#design-system
  ui: {
    colors: {
      primary: "blue",
      neutral: "slate",
    },
    button: {
      slots: {
        label: "text-sm font-semibold tracking-[-0.01em]",
        leadingIcon: "*:stroke-[1px]",
        trailingIcon: "*:stroke-[1px]",
      },
      compoundVariants: [
        {
          color: "neutral",
          variant: "ghost",
          class: "rounded-xl hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)]",
        },
      ],
      defaultVariants: {
        color: "neutral",
        variant: "ghost",
        size: "xl",
      },
    },
    input: {
      slots: {
        label: "text-sm font-semibold tracking-[-0.01em]",
        leadingIcon: "*:stroke-[1.5px]",
        trailingIcon: "*:stroke-[1px]",
      },
      defaultVariants: {
        size: "xl",
      },
    },
    select: {
      slots: {
        base: "rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-xs",
        content: "rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-[var(--dam-shadow)] p-1.5 backdrop-blur-md ring-0",
        viewport: "p-0.5 space-y-0.5",
        group: "p-0.5 space-y-0.5",
        item: "rounded-xl px-2.5 py-2 text-sm font-medium text-[var(--dam-ink)] cursor-pointer transition-colors data-[highlighted]:bg-[var(--dam-panel-raised)] data-[highlighted]:text-[var(--dam-ink)]",
        value: "text-sm font-medium text-[var(--dam-ink)]",
        leadingIcon: "*:stroke-[1.5px]",
        trailingIcon: "*:stroke-[1.5px] text-[var(--dam-muted)]",
        itemLeadingIcon: "*:stroke-[1.5px]",
        itemTrailingIcon: "*:stroke-[1.5px]",
        itemLabel: "text-sm font-medium",
        separator: "my-1 bg-[var(--dam-line)]",
        placeholder:
          "truncate text-[var(--dam-muted)] text-sm font-medium",
      },
      compoundVariants: [
        {
          color: "neutral",
          variant: "ghost",
          class:
            "rounded-xl hover:bg-[var(--dam-panel-raised)] hover:text-[var(--dam-ink)] focus:bg-[var(--dam-panel-raised)]",
        },
      ],
      defaultVariants: {
        color: "neutral",
        variant: "outline",
        size: "xl",
      },
    },
    selectMenu: {
      slots: {
        base: "rounded-xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-xs",
        content: "rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-[var(--dam-shadow)] p-1.5 backdrop-blur-md ring-0",
        item: "rounded-xl px-2.5 py-2 text-sm font-medium text-[var(--dam-ink)] cursor-pointer transition-colors data-[highlighted]:bg-[var(--dam-panel-raised)]",
        itemLabel: "text-sm font-medium",
        separator: "my-1 bg-[var(--dam-line)]",
      },
    },
    dropdownMenu: {
      slots: {
        content: "min-w-44 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-[var(--dam-shadow)] p-1.5 backdrop-blur-md ring-0",
        viewport: "p-0.5 space-y-0.5",
        group: "p-0.5 space-y-0.5",
        label: "px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider text-[var(--dam-muted)]",
        item: "rounded-xl px-2.5 py-2 text-sm font-medium text-[var(--dam-ink)] cursor-pointer transition-colors data-[highlighted]:bg-[var(--dam-panel-raised)] data-[highlighted]:text-[var(--dam-ink)]",
        itemLeadingIcon: "*:stroke-[1.5px]",
        itemTrailingIcon: "*:stroke-[1.5px]",
        itemLabel: "text-sm font-medium",
        separator: "my-1 bg-[var(--dam-line)]",
      },
      defaultVariants: {
        color: "neutral",
        variant: "ghost",
        size: "xl",
      },
    },
    contextMenu: {
      slots: {
        content: "min-w-48 rounded-2xl border border-[var(--dam-line)] bg-[var(--dam-panel-solid)] text-[var(--dam-ink)] shadow-[var(--dam-shadow)] p-1.5 backdrop-blur-md ring-0",
        item: "rounded-xl px-2.5 py-2 text-sm font-medium text-[var(--dam-ink)] cursor-pointer transition-colors data-[highlighted]:bg-[var(--dam-panel-raised)]",
        itemLabel: "text-sm font-medium",
        separator: "my-1 bg-[var(--dam-line)]",
      },
    },
    breadcrumb: {
      slots: {
        linkLabel: "text-sm font-medium",
      },
    },
    navigationMenu: {
      slots: {
        root: "",
        list: "",
        label: "py-2",
        linkLeadingIcon: "*:stroke-[1.5px]",
        linkTrailingIcon: "*:stroke-[1px]",
        linkLabel: "text-sm font-medium",
      },
      variants: {
        active: {
          false: {
            link: "text-neutral-900 dark:text-neutral-100",
          },
        },
        orientation: {
          horizontal: {
            root: "space-y-0",
            list: "space-y-0",
          },
          vertical: {
            root: "space-y-2",
            list: "space-y-2",
            link: "py-2",
          },
        },
      },
    },
    tabs: {
      slots: {
        tab: "text-sm font-medium",
      },
    },
    tooltip: {
      slots: {
        content:
          "bg-(--ui-bg-inverted) text-(--ui-bg) ring-(--ui-border-inverted)",
        arrow: "fill-(--ui-border-inverted)",
      },
    },
  },
});
