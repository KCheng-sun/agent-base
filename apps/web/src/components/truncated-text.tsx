"use client";

import { useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * 单行省略文本；悬浮或聚焦时实时测量，仅在实际溢出（scrollWidth > clientWidth）时打开 Tooltip 展示全文。
 * 不按测量结果切换组件树，避免卸载重建和 ResizeObserver 抖动。
 */
export function TruncatedText({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <Tooltip
      open={open}
      onOpenChange={(next) => {
        const el = ref.current;
        setOpen(next && Boolean(el && el.scrollWidth > el.clientWidth + 1));
      }}
    >
      <TooltipTrigger asChild>
        <span ref={ref} tabIndex={0} className={cn("block truncate", className)}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-md whitespace-normal break-words">{text}</TooltipContent>
    </Tooltip>
  );
}
