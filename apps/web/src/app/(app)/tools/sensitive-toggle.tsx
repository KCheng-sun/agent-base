"use client";

import { useState } from "react";

/** sensitive 开关：改完即持久化（PATCH），失败则回滚显示。 */
export function SensitiveToggle({ toolId, sensitive }: { toolId: string; sensitive: boolean }) {
  const [value, setValue] = useState(sensitive);
  const [busy, setBusy] = useState(false);

  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      <input
        type="checkbox"
        checked={value}
        disabled={busy}
        onChange={(e) => {
          const next = e.target.checked;
          setValue(next);
          setBusy(true);
          void fetch(`/api/tools/${toolId}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sensitive: next }),
          })
            .then((res) => {
              if (!res.ok) setValue(!next);
            })
            .finally(() => setBusy(false));
        }}
      />
      敏感
    </label>
  );
}
