// The app's sections and pages, shared by the desktop header (Sidebar) and the
// phone navigation (MobileNav).
import {
  BookOpenText,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  Handshake,
  Layers3,
  Radar,
  Boxes,
  Search,
  Users,
  Ship,
  Database,
  ClipboardCheck,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";

export interface NavPage {
  name: string;
  href: string;
  icon: LucideIcon;
}

export interface NavGroup {
  name: string;
  pages: NavPage[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    name: "Deals",
    pages: [
      { name: "Just Search", href: "/search", icon: Search },
      { name: "Catalogues", href: "/analysis", icon: BookOpenText },
      { name: "Deal Tracker", href: "/deal-tracker", icon: Handshake },
      { name: "Forecast", href: "/forecast", icon: ChartNoAxesCombined },
      { name: "Market Discovery", href: "/market-discovery", icon: Layers3 },
      { name: "My Portfolio", href: "/portfolio", icon: BriefcaseBusiness },
      { name: "Outreach", href: "/outreach", icon: Radar },
      { name: "Events", href: "/events", icon: CalendarDays },
    ],
  },
  {
    name: "Operations",
    pages: [
      { name: "Inventory", href: "/inventory", icon: Boxes },
      { name: "PO Tracker", href: "/po-tracker", icon: Ship },
      { name: "Field Force", href: "/field-force", icon: Users },
    ],
  },
  {
    name: "Data",
    pages: [
      { name: "Registries", href: "/registries", icon: Database },
      { name: "Doctors", href: "/doctors", icon: Stethoscope },
      { name: "Review", href: "/data-review", icon: ClipboardCheck },
    ],
  },
];

export function currentGroup(pathname: string): NavGroup {
  return NAV_GROUPS.find((g) => g.pages.some((p) => pathname.startsWith(p.href))) ?? NAV_GROUPS[0];
}

export function currentPage(pathname: string): NavPage | undefined {
  for (const g of NAV_GROUPS) {
    const p = g.pages.find((pg) => pathname.startsWith(pg.href));
    if (p) return p;
  }
  return undefined;
}
