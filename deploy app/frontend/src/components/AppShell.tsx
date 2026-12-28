"use client";

import { usePathname } from "next/navigation";
import { Sidebar } from "./Sidebar";
import { MobileNav } from "./MobileNav";
import { InstallBar, InstallProvider } from "./InstallApp";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isLogin = pathname === "/login";

  if (isLogin)
    return (
      <InstallProvider>
        <main>{children}</main>
        <div className="m-bottom m-bottom--login">
          <InstallBar />
        </div>
      </InstallProvider>
    );

  return (
    <InstallProvider>
      <div className="matthew-app">
        <Sidebar />
        <MobileNav />
        <main className="matthew-main">{children}</main>
      </div>
    </InstallProvider>
  );
}
