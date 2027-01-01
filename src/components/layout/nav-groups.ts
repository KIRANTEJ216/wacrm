import {
  Bell,
  Bot,
  CalendarCheck,
  CalendarClock,
  GitBranch,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  Radio,
  ReceiptText,
  Store,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  /** Key in the `Sidebar` message namespace. */
  labelKey: string;
  icon: LucideIcon;
  /**
   * When true, the nav row renders a small "Beta" chip after the label.
   * Purely informational — doesn't affect routing or access.
   */
  beta?: boolean;
}

export interface NavGroup {
  id: string;
  /** Key in the `Sidebar` message namespace. */
  labelKey: string;
  items: NavItem[];
}

/**
 * The sidebar's sections, in the order a lead moves through them: the
 * day's work, the sale, reaching more people, then what runs by itself.
 * Settings is not here because the sidebar pins it below the list.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "workspace",
    labelKey: "groupWorkspace",
    items: [
      { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
      { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
      { href: "/notifications", labelKey: "notifications", icon: Bell },
    ],
  },
  {
    id: "sales",
    labelKey: "groupSales",
    items: [
      { href: "/lead-sources", labelKey: "leadSources", icon: Inbox },
      { href: "/contacts", labelKey: "contacts", icon: Users },
      { href: "/pipelines", labelKey: "pipelines", icon: GitBranch },
      { href: "/follow-ups", labelKey: "followUps", icon: CalendarClock },
      { href: "/appointments", labelKey: "appointments", icon: CalendarCheck },
      { href: "/billing", labelKey: "billing", icon: ReceiptText },
    ],
  },
  {
    id: "marketing",
    labelKey: "groupMarketing",
    items: [
      { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
      { href: "/catalog", labelKey: "catalog", icon: Store },
    ],
  },
  {
    id: "automation",
    labelKey: "groupAutomation",
    items: [
      { href: "/automations", labelKey: "automations", icon: Zap },
      { href: "/flows", labelKey: "flows", icon: Workflow, beta: true },
      { href: "/agents", labelKey: "aiAgents", icon: Bot },
    ],
  },
];

export function isNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
