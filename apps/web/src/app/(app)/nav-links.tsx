"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, BellRing, ClipboardCheck, Cpu, Hand, History, Library, MessageSquare, Wrench, type LucideIcon } from "lucide-react";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

type Item = { href: string; label: string; icon: LucideIcon; adminOnly?: boolean };

const MAIN: Item[] = [
  { href: "/agents", label: "智能体", icon: Bot },
  { href: "/sessions", label: "会话记录", icon: MessageSquare },
  { href: "/runs", label: "运行记录", icon: History },
  { href: "/evaluations", label: "评测", icon: ClipboardCheck },
  { href: "/alerts", label: "告警", icon: BellRing },
  { href: "/approvals", label: "审批", icon: Hand },
];
/** 资源按项控权：Skill 库所有登录用户可用，工具库与模型供应商仅 admin。 */
const RESOURCES: Item[] = [
  { href: "/skills", label: "Skill 库", icon: Library },
  { href: "/tools", label: "工具库", icon: Wrench, adminOnly: true },
  { href: "/model-providers", label: "模型供应商", icon: Cpu, adminOnly: true },
];

export function NavLinks({ admin, pendingApprovals = 0 }: { admin: boolean; pendingApprovals?: number }) {
  const pathname = usePathname();
  // 手机端抽屉里的链接：点击后关抽屉（这版 Sidebar 不会随路径变化自动关）
  const { setOpenMobile } = useSidebar();
  const visible = (item: Item) => !item.adminOnly || admin;
  const groups: Array<{ label?: string; items: Item[] }> = [
    { items: MAIN },
    { label: "资源与配置", items: RESOURCES.filter(visible) },
  ].filter((g) => g.items.length > 0);
  return (
    <nav aria-label="主导航">
      {groups.map((group, index) => (
        <SidebarGroup key={group.label ?? index}>
          {group.label ? <SidebarGroupLabel>{group.label}</SidebarGroupLabel> : null}
          <SidebarGroupContent>
            <SidebarMenu>
              {group.items.map((item) => {
                // 详情页（如 /agents/{id}）也算所属栏目
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                      <Link href={item.href} aria-current={active ? "page" : undefined} onClick={() => setOpenMobile(false)}>
                        <item.icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {item.href === "/approvals" && pendingApprovals > 0 ? <SidebarMenuBadge>{pendingApprovals}</SidebarMenuBadge> : null}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </nav>
  );
}
