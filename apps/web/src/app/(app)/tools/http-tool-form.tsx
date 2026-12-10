"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { paramLocationLabel } from "@/lib/ui/labels";

const SCHEMA_PLACEHOLDER = '{"type":"object","properties":{"order_id":{"type":"string"}},"required":["order_id"]}';
const PARAM_LOCATIONS = ["query", "body"];

export function HttpToolForm({ onRegistered, onCancel }: { onRegistered: () => void; onCancel: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onRegister(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const name = String(fd.get("name") ?? "");
    let inputSchema: unknown;
    try {
      inputSchema = JSON.parse(String(fd.get("inputSchema") ?? "") || "{}");
    } catch {
      setError("输入 Schema 不是合法 JSON");
      return;
    }
    const authorization = String(fd.get("authorization") ?? "").trim();
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/tools", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            description: String(fd.get("description") ?? ""),
            method: String(fd.get("method") ?? "GET"),
            url: String(fd.get("url") ?? ""),
            paramLocation: String(fd.get("paramLocation") ?? "query"),
            inputSchema,
            ...(authorization ? { headers: { authorization } } : {}),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          // 表单内失败就地显示并保留输入
          setError(body.error ?? "注册失败");
          return;
        }
        toast.success(`已注册「${name}」`);
        form.reset();
        router.refresh();
        onRegistered();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6 sm:grid-cols-2" onSubmit={onRegister}>
      <div className="grid gap-2">
        <Label htmlFor="tool-name">名称</Label>
        <Input id="tool-name" name="name" required placeholder="get_order" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-description">描述</Label>
        <Input id="tool-description" name="description" placeholder="查询订单" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-url">URL</Label>
        <Input id="tool-url" name="url" type="url" required placeholder="https://api.example.com/orders" className="font-mono" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-method">方法</Label>
        <Input id="tool-method" name="method" required defaultValue="GET" placeholder="GET" className="font-mono" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-param-location">参数位置</Label>
        <Select name="paramLocation" defaultValue="query">
          <SelectTrigger id="tool-param-location" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PARAM_LOCATIONS.map((p) => (
              <SelectItem key={p} value={p}>
                {paramLocationLabel(p)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-authorization">鉴权头（可选）</Label>
        <Input id="tool-authorization" name="authorization" placeholder="Bearer ..." autoComplete="off" />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="tool-schema">输入 Schema（JSON Schema）</Label>
        <Textarea id="tool-schema" name="inputSchema" rows={5} spellCheck={false} placeholder={SCHEMA_PLACEHOLDER} className="min-h-28 font-mono" />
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
          注册
        </Button>
      </div>
    </form>
  );
}
