"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FileUploadButton } from "@/components/file-upload-button";
import { Button } from "@/components/ui/button";
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog";
import { SectionTitle } from "@/components/section-title";
import { formatBytes } from "@/lib/ui/format";
import { mutate } from "@/lib/ui/mutate";
import type { AttachmentView } from "@/lib/server/skills";
import { AttachmentPreviewDialog } from "./attachment-preview-dialog";

const isTextual = (a: AttachmentView) => a.contentType.startsWith("text/") || /^application\/(json|yaml|x-yaml|xml|javascript)$/.test(a.contentType);

export function SkillAttachments({ skillId, attachments }: { skillId: string; attachments: AttachmentView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <section className="grid gap-4">
      <div className="flex items-center justify-between gap-4">
        <SectionTitle>
          附件 <span className="text-sm font-normal text-muted-foreground">（{attachments.length}）</span>
        </SectionTitle>
        <FileUploadButton
          label="上传附件"
          multiple
          disabled={busy}
          onFiles={(files) => {
            setBusy(true);
            void (async () => {
              for (const file of files) {
                const fd = new FormData();
                fd.set("file", file);
                await mutate(`/api/skills/${skillId}/attachments`, { method: "POST", body: fd }, `上传「${file.name}」失败`);
              }
              router.refresh();
              setBusy(false);
            })();
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground">正文里可以用相对路径引用附件；智能体运行时会拿到附件清单，并按需读取文本附件。</p>
      {attachments.length > 0 ? (
        <ul className="grid max-h-80 content-start gap-2 overflow-y-auto pr-1">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate font-mono text-sm">{a.filename}</span>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(a.size)} · {a.contentType}
                </span>
              </div>
              <div className="flex shrink-0 gap-1">
                {isTextual(a) ? <AttachmentPreviewDialog skillId={skillId} attachment={a} /> : null}
                <Button variant="outline" size="sm" asChild>
                  <a href={`/api/skills/${skillId}/attachments/${a.id}`}>下载</a>
                </Button>
                <DeleteConfirmDialog
                  name={a.filename}
                  title={`删除附件「${a.filename}」？`}
                  description="删除后正文中对该文件的引用将失效，此操作无法撤销。"
                  endpoint={`/api/skills/${skillId}/attachments/${a.id}`}
                  successMessage={`已删除附件「${a.filename}」`}
                />
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
