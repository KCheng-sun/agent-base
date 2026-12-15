"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function AlertTestNotifyButton({ id, name }: { id: string; name: string }) {
  const [busy, setBusy] = useState(false);

  async function onClick() {
    setBusy(true);
    try {
      const res = await fetch(`/api/alerts/${id}/test`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.ok) toast.success(`已发送测试通知（${name}）`);
      else toast.error(body?.error ?? `发送测试通知失败（${name}）`);
    } catch {
      toast.error(`发送测试通知失败（${name}）`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} disabled={busy}>
      发送测试通知
    </Button>
  );
}
