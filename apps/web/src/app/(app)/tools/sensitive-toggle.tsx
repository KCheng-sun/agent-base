"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** sensitive 开关：改完即持久化（PATCH），失败则回滚显示。 */
export function SensitiveToggle({ toolId, sensitive }: { toolId: string; sensitive: boolean }) {
  const id = useId();
  const [value, setValue] = useState(sensitive);
  const [busy, setBusy] = useState(false);

  function toggle(next: boolean) {
    setValue(next);
    setBusy(true);
    fetch(`/api/tools/${toolId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sensitive: next }),
    })
      .then((res) => {
        if (res.ok) toast.success(next ? "已标记为敏感" : "已取消敏感");
        else throw new Error(String(res.status));
      })
      .catch(() => {
        setValue(!next);
        toast.error("更新失败");
      })
      .finally(() => setBusy(false));
  }

  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={value} disabled={busy} onCheckedChange={toggle} />
      <Label htmlFor={id}>敏感</Label>
    </div>
  );
}
