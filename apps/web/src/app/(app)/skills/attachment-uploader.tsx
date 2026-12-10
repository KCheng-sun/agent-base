"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { mutate } from "@/lib/ui/mutate";

export function AttachmentUploader({ skillId }: { skillId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  return (
    <Input
      type="file"
      aria-label="上传附件"
      disabled={busy}
      onChange={async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setBusy(true);
        const fd = new FormData();
        fd.set("file", file);
        if (await mutate(`/api/skills/${skillId}/attachments`, { method: "POST", body: fd }, "上传失败")) router.refresh();
        setBusy(false);
      }}
    />
  );
}
