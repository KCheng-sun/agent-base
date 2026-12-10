import Link from "next/link";
import { cookies } from "next/headers";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  return (
    <SidebarProvider>
      <Sidebar collapsible="icon" role="complementary" aria-label="侧边栏">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild size="lg">
                <Link href="/agents">
                  <span aria-hidden="true" className="grid size-8 place-items-center rounded-md bg-primary font-bold text-primary-foreground">
                    A
                  </span>
                  <span className="font-semibold">Agent Base</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <NavLinks admin={user?.role === "admin"} />
        </SidebarContent>
        <SidebarFooter>
          <p className="truncate px-2 text-xs text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden" title={user?.email}>
            {user?.email}
          </p>
          <SidebarMenu>
            <SidebarMenuItem>
              <LogoutButton />
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <div className="mx-auto w-full max-w-7xl p-6 md:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

export const dynamic = "force-dynamic";
