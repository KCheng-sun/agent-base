import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { LogoutButton } from "./logout-button";

const NAV = [
  { href: "/agents", label: "智能体" },
  { href: "/runs", label: "运行记录" },
  { href: "/playground", label: "Playground" },
  { href: "/skills", label: "Skill 库" },
];
const ADMIN_NAV = [
  { href: "/model-providers", label: "模型供应商" },
  { href: "/tools", label: "工具库" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-6">
          <Link href="/agents" className="font-semibold">
            Agent Base
          </Link>
          <nav className="flex gap-4 text-sm">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className="text-muted-foreground hover:text-foreground">
                {n.label}
              </Link>
            ))}
            {user?.role === "admin"
              ? ADMIN_NAV.map((n) => (
                  <Link key={n.href} href={n.href} className="text-muted-foreground hover:text-foreground">
                    {n.label}
                  </Link>
                ))
              : null}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm text-muted-foreground">
            {user ? <span>{user.email}</span> : null}
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}

export const dynamic = "force-dynamic";
