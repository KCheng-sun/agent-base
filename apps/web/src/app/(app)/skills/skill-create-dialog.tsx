"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SkillCreateForm } from "./skill-create-form";

export function SkillCreateDialog() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>新建 Skill</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建 Skill</DialogTitle>
          <DialogDescription>正文是 markdown，运行时注入智能体的系统提示。</DialogDescription>
        </DialogHeader>
        <SkillCreateForm onCreated={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
