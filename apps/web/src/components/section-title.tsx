import { cn } from "cn";

/** 页内分区标题（二级），全站同一字号与字重。 */
export function SectionTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 className={cn("text-lg font-semibold", className)} {...props} />;
}
