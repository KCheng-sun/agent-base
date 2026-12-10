"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { mutate } from "@/lib/ui/mutate";

export function PublishButton({ agentId }: { agentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function publish() {
    setBusy(true);
    if (await mutate(`/api/agents/${agentId}/publish`, { method: "POST" }, "发布失败")) router.refresh();
    setBusy(false);
  }
  return (
    <Button type="button" disabled={busy} onClick={() => void publish()}>
      发布
    </Button>
  );
}

export function RollbackButton({ agentId, versionId, disabled }: { agentId: string; versionId: string; disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function rollback() {
    setBusy(true);
    const ok = await mutate(
      `/api/agents/${agentId}/rollback`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId }) },
      "回滚失败",
    );
    if (ok) router.refresh();
    setBusy(false);
  }
  return (
    <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void rollback()}>
      回滚到此
    </Button>
  );
}

export function ApiKeyButton({ agentId, hasApiKey }: { agentId: string; hasApiKey: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function issue() {
    setBusy(true);
    try {
      const res = await fetch(`/api/agents/${agentId}/api-key`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { apiKey?: string; error?: string };
      if (res.ok && body.apiKey) setKey(body.apiKey);
      else toast.error(body.error ?? "签发失败");
    } catch {
      toast.error("签发失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid justify-start gap-2">
      <Button type="button" variant="outline" disabled={busy} onClick={() => void issue()}>
        {hasApiKey ? "重置 API key" : "签发 API key"}
      </Button>
      {key ? (
        <p className="text-sm text-muted-foreground">
          {hasApiKey ? "旧 key 已失效。新 key（仅显示一次）：" : "key（仅显示一次）："}
          <code className="rounded bg-muted px-1 font-mono">{key}</code>
        </p>
      ) : null}
    </div>
  );
}
