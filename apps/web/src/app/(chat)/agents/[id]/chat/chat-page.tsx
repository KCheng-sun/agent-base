"use client";

import { ChatWorkspace } from "@/components/chat/chat-workspace";

/** 全屏对话页的客户端外壳：把会话 id 同步到网址（刷新、分享链接都能回到同一段对话）。 */
export function ChatPage({ agentId, agentName, initialSessionId }: { agentId: string; agentName: string; initialSessionId: string | null }) {
  return (
    <ChatWorkspace
      agentId={agentId}
      agentName={agentName}
      initialSessionId={initialSessionId}
      variant="page"
      onSessionChange={(sessionId) => {
        const url = new URL(window.location.href);
        if (sessionId) url.searchParams.set("session", sessionId);
        else url.searchParams.delete("session");
        window.history.replaceState(null, "", url);
      }}
    />
  );
}
