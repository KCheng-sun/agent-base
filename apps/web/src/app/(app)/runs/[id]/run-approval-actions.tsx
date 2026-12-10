"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { mutate } from "@/lib/ui/mutate";

export function RunApprovalActions({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);

  async function act(action: "approve" | "reject") {
    setBusy(action);
    if (await mutate(`/api/runs/${runId}/${action}`, { method: "POST" })) router.refresh();
    setBusy(null);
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
