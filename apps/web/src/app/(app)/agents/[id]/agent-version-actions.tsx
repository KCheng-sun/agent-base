"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";

export function PublishButton({ agentId }: { agentId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      disabled={busy}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setBusy(true);
        void fetch(`/api/agents/${agentId}/publish`, { method: "POST" })
          .then((res) => {
            if (res.ok) router.refresh();
          })
          .finally(() => setBusy(false));
      }}
    >
      发布
    </Button>
  );
}

export function RollbackButton({ agentId, versionId, disabled }: { agentId: string; versionId: string; disabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy || disabled}
      onClick={(e: MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        setBusy(true);
        void fetch(`/api/agents/${agentId}/rollback`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ versionId }),
        })
          .then((res) => {
            if (res.ok) router.refresh();
          })
          .finally(() => setBusy(false));
      }}
    >
      回滚到此
    </Button>
  );
}

export function ApiKeyButton({ agentId, hasApiKey }: { agentId: string; hasApiKey: boolean }) {
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid justify-start gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={(e: MouseEvent<HTMLButtonElement>) => {
          e.preventDefault();
          setBusy(true);
          void fetch(`/api/agents/${agentId}/api-key`, { method: "POST" })
            .then(async (res) => {
              const body = (await res.json().catch(() => ({}))) as { apiKey?: string };
              if (res.ok && body.apiKey) setKey(body.apiKey);
            })
            .finally(() => setBusy(false));
        }}
      >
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
