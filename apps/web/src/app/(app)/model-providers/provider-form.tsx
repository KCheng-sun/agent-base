"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface ModelRow {
  id: string;
  contextWindow: string;
}

export function ProviderForm() {
  const router = useRouter();
  const [models, setModels] = useState<ModelRow[]>([{ id: "", contextWindow: "" }]);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function payload(form: HTMLFormElement) {
    const fd = new FormData(form);
    return {
      name: String(fd.get("name") ?? ""),
      type: String(fd.get("type") ?? ""),
      baseUrl: String(fd.get("baseUrl") ?? ""),
      apiKey: String(fd.get("apiKey") ?? ""),
      models: models
        .map((m) => ({ id: m.id.trim(), contextWindow: Number(m.contextWindow) }))
        .filter((m) => m.id),
    };
  }

  async function run(form: HTMLFormElement, url: string, okText: string, after?: () => void) {
    setMessage(null);
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload(form)),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; fields?: Array<{ path: string; message: string }> };
      if (!res.ok || body.ok === false) {
        const detail = body.fields?.map((f) => `${f.path}: ${f.message}`).join("；");
        setMessage({ kind: "error", text: body.error ?? "请求失败", });
        if (detail) setMessage({ kind: "error", text: `${body.error ?? "请求失败"}：${detail}` });
        return;
      }
      setMessage({ kind: "ok", text: okText });
      after?.();
    } finally {
      setBusy(false);
    }
  }

  function onTest(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    void run(e.currentTarget.form!, "/api/model-providers/test", "连接成功");
  }

  function onSave(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const form = e.currentTarget.form!;
    void run(form, "/api/model-providers", "已保存", () => {
      form.reset();
      setModels([{ id: "", contextWindow: "" }]);
      router.refresh();
    });
  }

  return (
    <form className="grid gap-4 rounded-lg border p-4 md:grid-cols-2" onReset={() => setModels([{ id: "", contextWindow: "" }])}>
      <div className="grid gap-2">
        <Label htmlFor="name">名称</Label>
        <Input id="name" name="name" required placeholder="deepseek" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="type">类型</Label>
        <select id="type" name="type" className="h-9 rounded-md border bg-background px-3 text-sm">
          <option value="openai-compatible">openai-compatible</option>
          <option value="anthropic">anthropic</option>
          <option value="openai">openai</option>
        </select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="baseUrl">Base URL</Label>
        <Input id="baseUrl" name="baseUrl" type="url" required placeholder="https://api.example.com/v1" />
        <p className="text-xs text-muted-foreground">需带版本前缀（如 /v1）：平台直接在其后拼接 /chat/completions（OpenAI 兼容）或 /messages（Anthropic）。</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="apiKey">API Key</Label>
        <Input id="apiKey" name="apiKey" type="password" required autoComplete="off" />
      </div>
      <div className="md:col-span-2 grid gap-2">
        <Label>模型列表</Label>
        {models.map((m, i) => (
          <div key={i} className="grid grid-cols-[1fr_10rem_auto] gap-2">
            <Input aria-label="模型 ID" placeholder="模型 ID，如 deepseek-chat" value={m.id} onChange={(e) => setModels(models.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))} />
            <Input aria-label="上下文窗口" placeholder="上下文窗口" inputMode="numeric" value={m.contextWindow} onChange={(e) => setModels(models.map((x, j) => (j === i ? { ...x, contextWindow: e.target.value } : x)))} />
            <Button type="button" variant="ghost" onClick={() => setModels(models.filter((_, j) => j !== i))} disabled={models.length === 1}>
              移除
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="w-fit" onClick={() => setModels([...models, { id: "", contextWindow: "" }])}>
          添加模型
        </Button>
      </div>
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive md:col-span-2" : "text-sm text-muted-foreground md:col-span-2"}>
          {message.text}
        </p>
      ) : null}
      <div className="flex gap-2 md:col-span-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onTest}>
          测试连接
        </Button>
        <Button type="button" disabled={busy} onClick={onSave}>
          保存
        </Button>
      </div>
    </form>
  );
}
