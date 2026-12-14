"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { ToolView } from "@/lib/server/tools";
import { HttpToolForm, type ProviderOption } from "./http-tool-form";

const contentClass = "max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl";

export function HttpToolDialog({ providers }: { providers: ProviderOption[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>注册 HTTP 工具</Button>
      </DialogTrigger>
      <DialogContent className={contentClass}>
        <DialogHeader>
          <DialogTitle>注册 HTTP 工具</DialogTitle>
          <DialogDescription>填一个 HTTP 接口，智能体即可把它当作工具调用；也可以粘贴 curl 让 AI 帮你回填。</DialogDescription>
        </DialogHeader>
        <HttpToolForm providers={providers} onDone={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}

export function HttpToolEditDialog({ tool, providers }: { tool: ToolView; providers: ProviderOption[] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          编辑
        </Button>
      </DialogTrigger>
      <DialogContent className={contentClass}>
        <DialogHeader>
          <DialogTitle>编辑工具「{tool.name}」</DialogTitle>
          <DialogDescription>已保存的请求头不会回显明文，留空即保留原值。</DialogDescription>
        </DialogHeader>
        <HttpToolForm tool={tool} providers={providers} onDone={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
