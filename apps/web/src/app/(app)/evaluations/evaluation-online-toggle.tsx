"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";

export function EvaluationOnlineToggle({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const [checked, setChecked] = useState(active);
  const [busy, setBusy] = useState(false);

  async function onChange(next: boolean) {
    setChecked(next);
    setBusy(true);
    try {
      const res = await fetch(`/api/evaluations/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: next ? "active" : "paused" }),
      });
      if (!res.ok) {
        setChecked(!next);
        toast.error(`切换在线评审「${name}」失败`);
        return;
      }
      toast.success(next ? `已启用「${name}」` : `已暂停「${name}」`);
      router.refresh();
    } catch {
      setChecked(!next);
      toast.error(`切换在线评审「${name}」失败`);
    } finally {
      setBusy(false);
    }
  }

  return <Switch aria-label={`启停 ${name}`} checked={checked} disabled={busy} onCheckedChange={onChange} />;
}
