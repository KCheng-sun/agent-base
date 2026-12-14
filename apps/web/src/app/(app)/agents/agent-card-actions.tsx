"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CardFooter } from "@/components/ui/card";
import { ApiKeyDialog } from "./api-key-dialog";
import { AgentChatDialog } from "./agent-chat-dialog";

/** 卡片上的「发布」：直接生成新版本并推进生产指针，提示成功后就地刷新（徽标随之更新），不跳转页面。 */
function PublishButton({ agentId, agentName }: { agentId: string; agentName: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function publish() {
    setBusy(true);
    try {
      const res = await fetch(`/api/agents/${agentId}/publish`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { version?: { version: number }; error?: string };
      if (res.ok && body.version) {
        toast.success(`已发布「${agentName}」v${body.version.version}`);
        router.refresh();
      } else toast.error(body.error ?? "发布失败");
    } catch {
      toast.error("发布失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void publish()}>
      发布
    </Button>
  );
}

/** 智能体卡片底部操作：主操作「使用 / 调试」在前（弹窗对话，目标可选生产 / 草稿 / 历史版本），其后「发布」「API key」。 */
export function AgentCardActions({ agentId, agentName, initialSessionId }: { agentId: string; agentName: string; initialSessionId: string | null }) {
  return (
    <CardFooter className="flex flex-wrap gap-2">
      <AgentChatDialog agentId={agentId} agentName={agentName} initialSessionId={initialSessionId} />
      <PublishButton agentId={agentId} agentName={agentName} />
      <ApiKeyDialog agentId={agentId} agentName={agentName} />
    </CardFooter>
  );
}
