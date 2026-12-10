"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useChatRun } from "@/lib/use-chat-run";
import { ChatMessageView } from "./chat-message";

export function ChatConsole({
  agentId,
  agentName,
  productionVersion,
  initialSessionId,
}: {
  agentId: string;
  agentName: string;
  productionVersion: number;
  /** 网址上的 ?session=，由服务端组件读出传入 */
  initialSessionId: string | null;
}) {
  const { messages, busy, send, decide, newConversation } = useChatRun(agentId, initialSessionId);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  // 新内容自动滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = () => {
    if (busy || !draft.trim()) return;
    void send(draft);
    setDraft("");
  };

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center gap-3 px-4">
          <h1 className="text-base font-medium">
            <Link href={`/agents/${agentId}`} className="flex items-center gap-1 hover:underline">
              <ArrowLeft className="size-4" aria-hidden="true" />
              {agentName}
            </Link>
          </h1>
          <span className="text-sm text-muted-foreground">生产版本 v{productionVersion}</span>
          <Button variant="outline" size="sm" className="ml-auto" onClick={newConversation}>
            新对话
          </Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-6">
        {messages.length === 0 ? <p className="text-center text-sm text-muted-foreground">开始和「{agentName}」对话。</p> : null}
        <div className="grid gap-4">
          {messages.map((message, i) => (
            <ChatMessageView key={i} message={message} onDecide={decide} />
          ))}
        </div>
        <div ref={endRef} />
      </main>
      <footer className="shrink-0 border-t">
        <form
          className="mx-auto flex w-full max-w-3xl items-end gap-2 px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Textarea
            aria-label="输入消息"
            placeholder={busy ? "等待回答…" : "输入消息…"}
            rows={1}
            className="min-h-10"
            value={draft}
            disabled={busy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <Button type="submit" disabled={busy || !draft.trim()}>
            发送
          </Button>
        </form>
      </footer>
    </div>
  );
}
