"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const SCHEMA_PLACEHOLDER = '{"type":"object","properties":{"order_id":{"type":"string"}},"required":["order_id"]}';

export function HttpToolForm() {
  const router = useRouter();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function onRegister(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const form = e.currentTarget.form!;
    const fd = new FormData(form);
    let inputSchema: unknown;
    try {
      inputSchema = JSON.parse(String(fd.get("inputSchema") ?? "") || "{}");
    } catch {
      setMessage({ kind: "error", text: "输入 Schema 不是合法 JSON" });
      return;
    }
    const authorization = String(fd.get("authorization") ?? "").trim();
    setMessage(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/tools", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: String(fd.get("name") ?? ""),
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
          setMessage({ kind: "error", text: body.error ?? "注册失败" });
          return;
        }
        setMessage({ kind: "ok", text: "已保存" });
        form.reset();
        router.refresh();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-4 rounded-lg border p-4 md:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="tool-name">名称</Label>
        <Input id="tool-name" name="name" required placeholder="get_order" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-description">描述</Label>
        <Input id="tool-description" name="description" placeholder="查询订单" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-method">方法</Label>
        <Input id="tool-method" name="method" required defaultValue="GET" placeholder="GET" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-url">URL</Label>
        <Input id="tool-url" name="url" type="url" required placeholder="https://api.example.com/orders" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-param-location">参数位置</Label>
        <select id="tool-param-location" name="paramLocation" className="h-9 rounded-md border bg-background px-3 text-sm">
          <option value="query">query</option>
          <option value="body">body</option>
        </select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tool-authorization">鉴权头（可选）</Label>
        <Input id="tool-authorization" name="authorization" placeholder="Bearer ..." autoComplete="off" />
      </div>
      <div className="grid gap-2 md:col-span-2">
        <Label htmlFor="tool-schema">输入 Schema（JSON Schema）</Label>
        <textarea
          id="tool-schema"
          name="inputSchema"
          rows={5}
          spellCheck={false}
          placeholder={SCHEMA_PLACEHOLDER}
          className="rounded-md border bg-background px-3 py-2 font-mono text-sm"
        />
      </div>
      {message ? (
        <p
          role={message.kind === "error" ? "alert" : "status"}
          className={message.kind === "error" ? "text-sm text-destructive md:col-span-2" : "text-sm text-muted-foreground md:col-span-2"}
        >
          {message.text}
        </p>
      ) : null}
      <div className="md:col-span-2">
        <Button type="button" disabled={busy} onClick={onRegister}>
          保存工具
        </Button>
      </div>
    </form>
  );
}
