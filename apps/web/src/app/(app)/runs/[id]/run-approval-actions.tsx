"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function RunApprovalActions({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  async function act(action: "approve" | "reject") {
    setBusy(action);
    try {
      const res = await fetch(`/api/runs/${runId}/${action}`, { method: "POST" });
      if (!res.ok) {
        // 非表单操作：失败原因用页内提示
        toast.error((await res.json().catch(() => ({}))).error ?? "操作失败");
        return;
      }
      router.refresh();
    } catch {
      toast.error("操作失败");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex gap-2">
      <Button type="button" disabled={busy !== null} onClick={() => void act("approve")}>
        批准
      </Button>
      <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void act("reject")}>
        拒绝
      </Button>
    </div>
  );
}
