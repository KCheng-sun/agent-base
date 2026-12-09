"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AttachmentUploader({ skillId }: { skillId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <input
      type="file"
      aria-label="上传附件"
      disabled={busy}
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setBusy(true);
        const fd = new FormData();
        fd.set("file", file);
        void fetch(`/api/skills/${skillId}/attachments`, { method: "POST", body: fd })
          .then((res) => {
            if (res.ok) router.refresh();
          })
          .finally(() => setBusy(false));
      }}
    />
  );
}
