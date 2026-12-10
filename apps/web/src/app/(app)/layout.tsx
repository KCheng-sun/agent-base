import Link from "next/link";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-6">
          <Link href="/agents" className="font-semibold">
            Agent Base
          </Link>
          <NavLinks admin={user?.role === "admin"} />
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
