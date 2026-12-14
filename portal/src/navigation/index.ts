import {
  Database,
  FileCheck,
  FlaskConical,
  HardDrive,
  Plug,
  Server,
  type LucideIcon,
} from "lucide-react";
import { matchPath } from "react-router";

export const navKeys = [
  "evaluations",
  "reports",
  "datasets",
  "dataSources",
  "platforms",
  "connectors",
] as const;

export type NavKey = (typeof navKeys)[number];

export const navSections = ["workflow", "foundation", "integration"] as const;

export type NavSection = (typeof navSections)[number];

export interface NavItem {
  href: string;
  icon: LucideIcon;
  key: NavKey;
  section: NavSection;
}

export const primaryNavItems: readonly NavItem[] = [
  {
    href: "/evaluations",
    icon: FlaskConical,
    key: "evaluations",
    section: "workflow",
  },
  {
    href: "/reports",
    icon: FileCheck,
    key: "reports",
    section: "workflow",
  },
  {
    href: "/datasets",
    icon: Database,
    key: "datasets",
    section: "foundation",
  },
  {
    href: "/data-sources",
    icon: HardDrive,
    key: "dataSources",
    section: "foundation",
  },
  {
    href: "/platforms",
    icon: Server,
    key: "platforms",
    section: "integration",
  },
  {
    href: "/connectors",
    icon: Plug,
    key: "connectors",
    section: "integration",
  },
];

export function findActiveNavItem(pathname: string): NavItem | undefined {
  return primaryNavItems.find(
    (item) => matchPath({ end: false, path: item.href }, pathname) !== null,
  );
}
