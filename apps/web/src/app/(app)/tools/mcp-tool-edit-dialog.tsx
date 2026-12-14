"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { ToolView } from "@/lib/server/tools";
import { McpToolEditForm } from "./mcp-tool-edit-form";

export function McpToolEditDialog({ tool }: { tool: ToolView }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          编辑
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>编辑工具「{tool.name}」</DialogTitle>
          <DialogDescription>MCP 工具的名称与参数由源服务器决定，这里只能改说明与敏感标记。</DialogDescription>
        </DialogHeader>
        <McpToolEditForm toolId={tool.id} name={tool.name} description={tool.description} sensitive={tool.sensitive} onSaved={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
