import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { countPendingApprovals } from "@/lib/server/approvals";
import { LogoutButton } from "./logout-button";
import { NavLinks } from "./nav-links";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const user = await getSessionUserByCookieHeader(cookieStore.toString());
  // proxy 只看 cookie 是否存在：cookie 还在但会话已失效（过期 / 服务端清库）时要在这里跳登录，不能渲染空壳
  if (!user) redirect("/login");
  return (
    // 折叠状态由 SidebarProvider 写进 sidebar_state cookie，这里读回来：刷新后不弹回展开
    <SidebarProvider defaultOpen={cookieStore.get("sidebar_state")?.value !== "false"}>
      <Sidebar collapsible="icon" role="complementary" aria-label="侧边栏">
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild size="lg">
                <Link href="/agents">
                  <span aria-hidden="true" className="grid size-8 place-items-center rounded-md bg-primary font-bold text-primary-foreground group-data-[collapsible=icon]:size-4 group-data-[collapsible=icon]:text-[10px] group-data-[collapsible=icon]:mx-auto">
                    A
                  </span>
                  <span className="font-semibold group-data-[collapsible=icon]:hidden">Agent Base</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <NavLinks admin={user?.role === "admin"} pendingApprovals={await countPendingApprovals()} />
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
      <SidebarInset className="min-w-0">
        <div className="mx-auto w-full max-w-7xl p-6 md:p-8">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

export const dynamic = "force-dynamic";
