"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { mutate } from "@/lib/ui/mutate";

export function RollbackButton({ agentId, versionId, disabled }: { agentId: string; versionId: string; disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function rollback() {
    setBusy(true);
    const ok = await mutate(
      `/api/agents/${agentId}/rollback`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId }) },
      "回滚失败",
    );
    if (ok) router.refresh();
    setBusy(false);
  }
  return (
    <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void rollback()}>
      回滚到此
    </Button>
  );
}

