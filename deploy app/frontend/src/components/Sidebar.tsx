"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUPS as groups, currentGroup } from "@/lib/nav";

export function Sidebar() {
  const pathname = usePathname();
  const group = currentGroup(pathname);

  return (
    <header className="matthew-header">
      <div className="matthew-header__inner">
        <Link href="/search" className="matthew-brand" aria-label="Dirac home">
          <span className="matthew-mark" aria-hidden="true">
            <span />
          </span>
          <span>
            <strong>Dirac</strong>
            <small>COMIX BD Intelligence</small>
          </span>
        </Link>

        <nav className="matthew-groups" aria-label="Sections">
          {groups.map((g) => (
            <Link key={g.name} href={g.pages[0].href} className={g === group ? "is-active" : ""}>
              {g.name}
            </Link>
          ))}
        </nav>

        <nav className="matthew-nav" aria-label={`${group.name} pages`}>
          {group.pages.map(({ name, href, icon: Icon }) => {
            const active = pathname.startsWith(href);
            return (
              <Link key={name} href={href} className={active ? "is-active" : ""}>
                <Icon aria-hidden="true" />
                <span>{name}</span>
              </Link>
            );
          })}
        </nav>

        <div className="matthew-market">
          <span /> UAE · Private
        </div>
      </div>
    </header>
  );
}
