"use client";

// Phone navigation (≤ 760px; the desktop header is hidden there, see globals.css):
// a compact top bar, a bottom tab bar with the most used pages, and a Menu sheet
// with every page, the install button and sign out.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpenText, Boxes, Handshake, LogOut, Menu, PlusSquare, Search, X } from "lucide-react";
import { NAV_GROUPS, currentGroup, currentPage } from "@/lib/nav";
import { api } from "@/lib/api";
import { InstallBar, useInstallApp } from "./InstallApp";

const TABS = [
  { name: "Search", href: "/search", icon: Search },
  { name: "Catalogues", href: "/analysis", icon: BookOpenText },
  { name: "Deals", href: "/deal-tracker", icon: Handshake },
  { name: "Inventory", href: "/inventory", icon: Boxes },
];

export function MobileNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const page = currentPage(pathname);
  const group = currentGroup(pathname);
  const onTab = TABS.some((t) => pathname.startsWith(t.href));

  // Close the menu whenever the page changes.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <header className="m-topbar">
        <Link href="/search" className="m-topbar__brand" aria-label="Dirac home">
          <span className="matthew-mark" aria-hidden="true">
            <span />
          </span>
          <strong>Dirac</strong>
        </Link>
        {page && (
          <span className="m-topbar__page">
            <small>{group.name}</small>
            {page.name}
          </span>
        )}
        <button type="button" className="m-icon-btn" aria-label="Open menu" onClick={() => setOpen(true)}>
          <Menu />
        </button>
      </header>

      <div className="m-bottom">
        <InstallBar />
        <nav className="m-tabbar" aria-label="Main">
          {TABS.map(({ name, href, icon: Icon }) => (
            <Link key={href} href={href} className={pathname.startsWith(href) ? "is-active" : ""}>
              <Icon aria-hidden="true" />
              <span>{name}</span>
            </Link>
          ))}
          <button type="button" className={!onTab ? "is-active" : ""} onClick={() => setOpen(true)}>
            <Menu aria-hidden="true" />
            <span>Menu</span>
          </button>
        </nav>
      </div>

      {open && <MenuSheet pathname={pathname} onClose={() => setOpen(false)} />}
    </>
  );
}

function MenuSheet({ pathname, onClose }: { pathname: string; onClose: () => void }) {
  const { canInstall, install } = useInstallApp();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const signOut = async () => {
    try {
      await api.logout();
    } finally {
      window.location.href = "/login";
    }
  };

  return createPortal(
    <div className="m-sheet-backdrop" onClick={onClose} role="presentation">
      <div
        className="m-sheet m-menu"
        role="dialog"
        aria-modal="true"
        aria-label="All pages"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="m-sheet__grab" aria-hidden="true" />
        <div className="m-sheet__head">
          <div>
            <p className="matthew-eyebrow">COMIX BD Intelligence</p>
            <h2>All pages</h2>
          </div>
          <button type="button" className="m-icon-btn" onClick={onClose} aria-label="Close menu">
            <X />
          </button>
        </div>

        <div className="m-menu__body">
          {NAV_GROUPS.map((g) => (
            <section key={g.name}>
              <h3>{g.name}</h3>
              <div className="m-menu__grid">
                {g.pages.map(({ name, href, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={onClose}
                    className={pathname.startsWith(href) ? "is-active" : ""}
                  >
                    <Icon aria-hidden="true" />
                    <span>{name}</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}

          <div className="m-menu__footer">
            {canInstall && (
              <button
                type="button"
                className="m-primary-btn"
                onClick={() => {
                  onClose();
                  install();
                }}
              >
                <PlusSquare aria-hidden="true" /> Add to home screen
              </button>
            )}
            <button type="button" className="m-ghost-btn" onClick={signOut}>
              <LogOut aria-hidden="true" /> Sign out
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
