import Link from "next/link";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ViewSwitchItem {
  label: ReactNode;
  active: boolean;
  /** 链接式：视图由 URL 决定，可刷新、可深链；不传则为按钮式。 */
  href?: string;
  onClick?: () => void;
}

/** 分段切换：同一内容的几个互斥视图（审批页的「待审批 / 已处理」、流程图的「流程图 / 列表」）。选中项白底浮起，外观同 shadcn Tabs。 */
export function ViewSwitch({ label, items, className }: { label: string; items: ViewSwitchItem[]; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex w-fit items-center gap-1 rounded-md bg-muted p-1", className)}>
      {items.map((item, i) => {
        const look = "text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm";
        const state = item.active ? "active" : "inactive";
        return item.href ? (
          <Button key={i} asChild size="sm" variant="ghost" className={look} data-state={state} aria-current={item.active ? "page" : undefined}>
            <Link href={item.href}>{item.label}</Link>
          </Button>
        ) : (
          <Button key={i} size="sm" variant="ghost" className={look} data-state={state} aria-pressed={item.active} onClick={item.onClick}>
            {item.label}
          </Button>
        );
      })}
    </div>
  );
}
