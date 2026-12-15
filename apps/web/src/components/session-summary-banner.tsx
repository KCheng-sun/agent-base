"use client";

import { ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

/** 会话摘要折叠块（session-summary spec「摘要可见」）：仅 summary 非空时渲染，默认折叠，完整对话照常展示。 */
export function SessionSummaryBanner({ summary, summarizedRounds, className }: { summary: string | null; summarizedRounds: number; className?: string }) {
  if (!summary || summarizedRounds <= 0) return null;
  return (
    <Collapsible className={className} data-slot="session-summary">
      <CollapsibleTrigger className="group flex w-full list-none items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-left text-xs text-muted-foreground">
        <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
        <span>
          已将前 {summarizedRounds} 轮压缩为摘要
          <span className="ml-1 underline underline-offset-3 group-data-[state=open]:hidden">展开</span>
          <span className="ml-1 underline underline-offset-3 group-data-[state=closed]:hidden">收起</span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <p className="whitespace-pre-wrap rounded-lg border bg-muted/40 p-3 text-xs">此前对话摘要（第 1–{summarizedRounds} 轮）：{summary}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
