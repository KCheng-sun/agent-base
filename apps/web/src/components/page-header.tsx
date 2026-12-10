import type { ReactNode } from "react";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

/** 每页统一的页头：切换侧边栏按钮 + 一级标题 + 可选说明，右侧放该页的主操作。 */
export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="flex items-start gap-3">
        <div className="flex items-center gap-3">
          <SidebarTrigger aria-label="切换侧边栏" />
          <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
        </div>
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
