"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function RunApprovalActions({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  async function act(action: "approve" | "reject") {
    setBusy(action);
    try {
      const res = await fetch(`/api/runs/${runId}/${action}`, { method: "POST" });
      if (!res.ok) {
        alert((await res.json().catch(() => ({}))).error ?? "操作失败");
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex gap-2">
      <button type="button" disabled={busy !== null} onClick={() => void act("approve")} className="rounded-lg border px-4 py-2 text-sm">
        批准
      </button>
      <button type="button" disabled={busy !== null} onClick={() => void act("reject")} className="rounded-lg border px-4 py-2 text-sm">
        拒绝
      </button>
    </div>
  );
}
