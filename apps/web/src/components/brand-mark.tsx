import { cn } from "@/lib/utils";

/** 品牌标识。SVG 只有一份（`src/app/icon.svg`，Next 约定同时作为 favicon）；渐变色阶是写死的品牌色，不走界面令牌。 */
export function BrandMark({ className }: { className?: string }) {
  return <img src="/icon.svg" alt="" aria-hidden="true" className={cn("size-8 rounded-lg", className)} />;
}
