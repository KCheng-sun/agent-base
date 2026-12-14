"use client";

import { useState } from "react";
import { ChatWorkspace } from "@/components/chat/chat-workspace";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/** 卡片上的「使用 / 调试」：大号弹窗（窄屏全屏）承载与全屏页相同的对话工作区。initialSessionId 用于从会话记录页直接打开某段对话。 */
export function AgentChatDialog({ agentId, agentName, initialSessionId = null }: { agentId: string; agentName: string; initialSessionId?: string | null }) {
  const [open, setOpen] = useState(initialSessionId !== null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`使用 / 调试 ${agentName}`}>
          使用 / 调试
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="h-[100dvh] max-w-none gap-0 overflow-hidden p-0 sm:h-[85dvh] sm:max-w-5xl">
        <DialogTitle className="sr-only">与「{agentName}」对话</DialogTitle>
        <ChatWorkspace agentId={agentId} agentName={agentName} initialSessionId={initialSessionId} variant="dialog" onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
