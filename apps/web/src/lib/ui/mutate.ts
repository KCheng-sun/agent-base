import { toast } from "sonner";

/**
 * 页内非表单操作（发布、回滚、审批、上传附件…）：失败原因用页内提示显示服务端返回的信息。
 * 成功返回 true，由调用方决定怎么刷新。
 */
export async function mutate(url: string, init: RequestInit, fallback = "操作失败"): Promise<boolean> {
  try {
    const res = await fetch(url, init);
    if (res.ok) return true;
    toast.error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? fallback);
  } catch {
    toast.error(fallback);
  }
  return false;
}
