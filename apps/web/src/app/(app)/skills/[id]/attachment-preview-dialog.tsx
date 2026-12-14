"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { AttachmentView } from "@/lib/server/skills";

/** 文本附件就地预览：打开时经 ?inline=1 取文本，不触发下载。 */
export function AttachmentPreviewDialog({ skillId, attachment }: { skillId: string; attachment: AttachmentView }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            setText(null);
            setError(null);
            try {
              const res = await fetch(`/api/skills/${skillId}/attachments/${attachment.id}?inline=1`);
              if (!res.ok) throw new Error("加载失败");
              setText(await res.text());
            } catch {
              setError("加载失败");
            }
          }}
        >
          预览
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>附件「{attachment.filename}」</DialogTitle>
          <DialogDescription>只读预览，修改请删除后重新上传。</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : (
          <pre className="max-h-[65vh] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">{text ?? "加载中…"}</pre>
        )}
      </DialogContent>
    </Dialog>
  );
}
