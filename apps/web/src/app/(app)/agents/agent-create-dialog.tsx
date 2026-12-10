"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AgentCreateForm, type Provider } from "./agent-create-form";

export function AgentCreateDialog({ providers }: { providers: Provider[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>新建智能体</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新建智能体草稿</DialogTitle>
          <DialogDescription>先保存为草稿，发布后即可在对话中使用。</DialogDescription>
        </DialogHeader>
        <AgentCreateForm providers={providers} onCreated={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
