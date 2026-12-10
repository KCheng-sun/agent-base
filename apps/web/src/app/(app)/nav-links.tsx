"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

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

export function NavLinks({ admin }: { admin: boolean }) {
  const pathname = usePathname();
  const items = admin ? [...NAV, ...ADMIN_NAV] : NAV;
  return (
    <nav className="flex gap-1 text-sm">
      {items.map((n) => {
        // 详情页（如 /agents/{id}）也算所属栏目
        const active = pathname === n.href || pathname.startsWith(`${n.href}/`);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
