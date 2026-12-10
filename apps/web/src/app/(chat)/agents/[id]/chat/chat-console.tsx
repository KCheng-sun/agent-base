"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export function ChatConsole({ agentId, agentName, productionVersion }: { agentId: string; agentName: string; productionVersion: number }) {
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center gap-3 px-4">
          <Link href={`/agents/${agentId}`} className="flex items-center gap-1 font-medium hover:underline">
            <ArrowLeft className="size-4" aria-hidden="true" />
            {agentName}
          </Link>
          <span className="text-sm text-muted-foreground">生产版本 v{productionVersion}</span>
          <Button variant="outline" size="sm" className="ml-auto">
            新对话
          </Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 overflow-y-auto px-4 py-6">
        <p className="text-center text-sm text-muted-foreground">开始和「{agentName}」对话。</p>
      </main>
      <footer className="shrink-0 border-t">
        <form className="mx-auto flex w-full max-w-3xl items-end gap-2 px-4 py-3">
          <Textarea aria-label="输入消息" placeholder="输入消息…" rows={1} className="min-h-10" />
          <Button>发送</Button>
        </form>
      </footer>
    </div>
  );
}
