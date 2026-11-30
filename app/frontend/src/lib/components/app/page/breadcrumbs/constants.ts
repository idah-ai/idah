import type { PageBreadcrumbItem } from "@/components/app/page/page-breadcrumb.svelte";

/** IAM */
export const accountBreadcrumb: PageBreadcrumbItem = { label: "Accounts", href: "/accounts" };
export const organizationBreadcrumb: PageBreadcrumbItem = { label: "Organizations", href: "/organizations" };
export const apiKeyBreadcrumb: PageBreadcrumbItem = { label: "API Keys", href: "/api-keys" };
export const storageTargetBreadcrumb: PageBreadcrumbItem = { label: "Storage Targets", href: "/storage-targets" };

/** DATASETS */
export const projectBreadcrumb: PageBreadcrumbItem = { label: "Projects", href: "/projects" };

/** SETTINGS */
export const settingBreadcrumb: PageBreadcrumbItem = { label: "Settings", href: "/settings" };
export const webhookBreadcrumb: PageBreadcrumbItem = { label: "Webhooks", href: "/webhooks" };
