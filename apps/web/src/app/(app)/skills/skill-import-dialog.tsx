"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SkillImportForm } from "./skill-import-form";

export function SkillImportDialog() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">导入 Skill 压缩包</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>导入 Skill 压缩包</DialogTitle>
          <DialogDescription>把 .zip 技能包导入库中：SKILL.md 作为正文，其余文件作为附件。</DialogDescription>
        </DialogHeader>
        <SkillImportForm onImported={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
