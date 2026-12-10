"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { McpSourceForm } from "./mcp-source-form";

export function McpSourceDialog() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary">注册 MCP 源</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>注册 MCP 源</DialogTitle>
          <DialogDescription>注册时会连接该地址，并列出它提供的工具。</DialogDescription>
        </DialogHeader>
        <McpSourceForm onRegistered={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
