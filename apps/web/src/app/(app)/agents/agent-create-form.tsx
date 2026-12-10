"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const name = String(fd.get("name") ?? "");
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/agents", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            systemPrompt: String(fd.get("systemPrompt") ?? ""),
            providerId,
            model: String(fd.get("model") ?? ""),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          // 表单内失败就地显示并保留输入
          setError(body.error ?? "创建失败");
          return;
        }
        toast.success(`已创建「${name}」`);
        form.reset();
        router.refresh();
        onCreated();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6 sm:grid-cols-2" onSubmit={onCreate}>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="agent-name">名称</Label>
        <Input id="agent-name" name="name" required placeholder="退款客服" />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="agent-prompt">系统提示</Label>
        <Textarea id="agent-prompt" name="systemPrompt" rows={5} spellCheck={false} placeholder="你是退款专员…" className="min-h-28 font-mono" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="agent-provider">供应商</Label>
        <Select value={providerId} onValueChange={setProviderId}>
          <SelectTrigger id="agent-provider" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {providers.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {/* 换供应商后模型列表变化：用 key 重挂，默认值回到该供应商的第一个模型 */}
      <div className="grid gap-2" key={provider.id}>
        <Label htmlFor="agent-model">模型</Label>
        <Select name="model" defaultValue={provider.models[0]?.id}>
          <SelectTrigger id="agent-model" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {provider.models.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive sm:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 sm:col-span-2">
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
