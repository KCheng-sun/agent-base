"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { SkillView } from "@/lib/server/skills";
import { AttachmentUploader } from "./attachment-uploader";
import { SkillEditor } from "./skill-editor";

export function SkillEditDialog({ skill }: { skill: SkillView }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`编辑 ${skill.name}`}>
          编辑
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>编辑 Skill「{skill.name}」</DialogTitle>
          <DialogDescription>修改正文或管理附件。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6">
          <SkillEditor skillId={skill.id} body={skill.body} />
          <div className="grid gap-2">
            <span className="text-sm font-medium">附件</span>
            {skill.attachments.map((a) => (
              <Link key={a.id} href={`/api/skills/${skill.id}/attachments/${a.id}`} className="text-sm underline underline-offset-3">
                {a.filename}（{a.size} 字节）
              </Link>
            ))}
            <AttachmentUploader skillId={skill.id} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
