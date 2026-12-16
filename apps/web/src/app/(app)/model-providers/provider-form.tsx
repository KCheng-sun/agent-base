"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent, type MouseEvent } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { providerTypeLabel } from "@/lib/ui/labels";

interface ModelRow {
  id: string;
  contextWindow: string;
}

const PROVIDER_TYPES = ["openai-compatible", "anthropic", "openai"];
const emptyModels = (): ModelRow[] => [{ id: "", contextWindow: "" }];

export function ProviderForm({ onSaved, onCancel }: { onSaved: () => void; onCancel: () => void }) {
  const router = useRouter();
  const [models, setModels] = useState<ModelRow[]>(emptyModels);
  const [error, setError] = useState<string | null>(null);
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
  const patchModel = (index: number, key: keyof ModelRow, value: string) => setModels(models.map((x, j) => (j === index ? { ...x, [key]: value } : x)));

  /** 失败就地显示并保留输入；成功结果交给页面提示 */
  async function submit(form: HTMLFormElement, url: string, okText: string, after?: () => void) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload(form)),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; fields?: Array<{ path: string; message: string }> };
      if (!res.ok || body.ok === false) {
        // 与 error 相同的字段文案（如出站地址校验）不再重复拼一遍
        const detail = body.fields?.filter((f) => f.message !== body.error).map((f) => `${f.path}: ${f.message}`).join("；");
        setError(detail ? `${body.error ?? "请求失败"}：${detail}` : (body.error ?? "请求失败"));
        return;
      }
      toast.success(okText);
      after?.();
    } finally {
      setBusy(false);
    }
  }

  function onTest(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    void submit(e.currentTarget.form!, "/api/model-providers/test", "连接成功");
  }

  function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    void submit(form, "/api/model-providers", `已保存「${payload(form).name}」`, () => {
      form.reset();
      setModels(emptyModels());
      router.refresh();
      onSaved();
    });
  }

  return (
    <form className="grid gap-6 sm:grid-cols-2" onSubmit={onSave} onReset={() => setModels(emptyModels())}>
      <div className="grid gap-2">
        <Label htmlFor="name">名称</Label>
        <Input id="name" name="name" required placeholder="deepseek" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="type">类型</Label>
        <Select name="type" defaultValue="openai-compatible">
          <SelectTrigger id="type" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PROVIDER_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {providerTypeLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="baseUrl">Base URL</Label>
        <Input id="baseUrl" name="baseUrl" type="url" required placeholder="https://api.example.com/v1" className="font-mono" />
        <p className="text-xs text-muted-foreground">需带版本前缀（如 /v1）：平台直接在其后拼接 /chat/completions（OpenAI 兼容）或 /messages（Anthropic）。</p>
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="apiKey">API Key</Label>
        <Input id="apiKey" name="apiKey" type="password" required autoComplete="off" />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label>模型列表</Label>
        {models.map((m, i) => (
          <div key={i} className="grid grid-cols-[1fr_8rem_auto] items-center gap-2">
            <Input aria-label="模型 ID" placeholder="模型 ID，如 deepseek-chat" value={m.id} onChange={(e) => patchModel(i, "id", e.target.value)} />
            <Input aria-label="上下文窗口" placeholder="上下文窗口" inputMode="numeric" value={m.contextWindow} onChange={(e) => patchModel(i, "contextWindow", e.target.value)} />
            <Button type="button" variant="ghost" size="icon" aria-label="移除模型" disabled={models.length === 1} onClick={() => setModels(models.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="w-fit" onClick={() => setModels([...models, ...emptyModels()])}>
          添加模型
        </Button>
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
        <Button type="button" variant="outline" disabled={busy} onClick={onTest}>
          测试连接
        </Button>
        <Button type="submit" disabled={busy}>
          保存
        </Button>
      </div>
    </form>
  );
}
