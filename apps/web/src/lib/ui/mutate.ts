import { toast } from "sonner";

/**
 * 页内非表单操作（发布、回滚、审批、上传附件、删除…）：失败原因用页内提示显示服务端返回的信息；
 * 后端因草稿引用拒绝删除（409 + agents 名单）时，把占用的智能体名拼进提示。
 * 成功返回 true，由调用方决定怎么刷新。
 */
export async function mutate(url: string, init: RequestInit, fallback = "操作失败"): Promise<boolean> {
  try {
    const res = await fetch(url, init);
    if (res.ok) return true;
    const body = (await res.json().catch(() => null)) as {
      error?: string;
      agents?: Array<{ name: string }>;
      evaluations?: Array<{ name: string }>;
    } | null;
    const referrers = (body?.agents ?? body?.evaluations)?.map((a) => a.name).join("、");
    toast.error(referrers ? `${body?.error ?? fallback}：${referrers}` : (body?.error ?? fallback));
  } catch {
    toast.error(fallback);
  }
  return false;
}
