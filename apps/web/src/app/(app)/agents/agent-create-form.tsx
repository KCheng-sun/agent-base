"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type Provider = { id: string; name: string; models: Array<{ id: string }> };

export function AgentCreateForm({
  providers,
  onCreated,
  onCancel,
}: {
  providers: Provider[];
  onCreated: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [providerId, setProviderId] = useState(providers[0]!.id);
  const provider = providers.find((p) => p.id === providerId)!;
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setMessage(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/agents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: String(fd.get("name") ?? ""),
            systemPrompt: String(fd.get("systemPrompt") ?? ""),
            providerId,
            model: String(fd.get("model") ?? ""),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setMessage({ kind: "error", text: body.error ?? "创建失败" });
          return;
        }
        form.reset();
        router.refresh();
        onCreated();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-4" onSubmit={onCreate}>
      <div className="grid gap-2">
        <Label htmlFor="agent-name">名称</Label>
        <Input id="agent-name" name="name" required placeholder="退款客服" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="agent-prompt">系统提示</Label>
        <textarea
          id="agent-prompt"
          name="systemPrompt"
          rows={4}
          spellCheck={false}
          placeholder="你是退款专员…"
          className="rounded-md border bg-background px-3 py-2 font-mono text-sm"
        />
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="agent-provider">供应商</Label>
          <select
            id="agent-provider"
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="agent-model">模型</Label>
          <select id="agent-model" name="model" className="rounded-md border bg-background px-3 py-2 text-sm" required>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        </div>
      </div>
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={busy}>
          创建
        </Button>
      </div>
    </form>
  );
}
