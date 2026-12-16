import Link from "next/link";
import type { Page } from "@agent-base/db";
import { totalPages } from "@agent-base/db";
import { Button } from "@/components/ui/button";

type Props = {
  /** 列表函数返回的分页结果 */
  of: Page<unknown>;
  /** 列表页路径 */
  href: string;
  /** 当前 URL 参数，翻页时原样保留（`page` 自身除外） */
  query?: Record<string, string | string[] | undefined>;
  /** 卡片表格里放在末尾时传 `border-t` */
  className?: string;
  /** 同一页有多个列表时，第二个起的页码参数名（如 `sources`） */
  param?: string;
};

/** 列表底部的分页器；只有一页时不渲染。第 1 页不带 page 参数。 */
export function Pager({ of, href, query = {}, className = "", param = "page" }: Props) {
  const pages = totalPages(of.total, of.pageSize);
  if (pages <= 1) return null;
  const url = (p: number) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (key !== param && typeof value === "string" && value !== "") qs.set(key, value);
    }
    if (p > 1) qs.set(param, String(p));
    const s = qs.toString();
    return s ? `${href}?${s}` : href;
  };
  return (
    <nav aria-label="分页" className={`flex items-center justify-between gap-2 px-4 py-3 ${className}`}>
      <p className="text-sm text-muted-foreground">
        第 {of.page} / {pages} 页 · 共 {of.total} 条
      </p>
      <div className="flex gap-2">
        {of.page > 1 ? (
          <Button variant="outline" size="sm" asChild>
            <Link href={url(of.page - 1)}>上一页</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            上一页
          </Button>
        )}
        {of.page < pages ? (
          <Button variant="outline" size="sm" asChild>
            <Link href={url(of.page + 1)}>下一页</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            下一页
          </Button>
        )}
      </div>
    </nav>
  );
}
