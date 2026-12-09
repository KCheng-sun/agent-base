"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function McpSourceForm() {
  const router = useRouter();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function onRegister(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const form = e.currentTarget.form!;
    const fd = new FormData(form);
    const authorization = String(fd.get("authorization") ?? "").trim();
    setMessage(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/tool-sources", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: String(fd.get("name") ?? ""),
            transport: String(fd.get("transport") ?? "http"),
            url: String(fd.get("url") ?? ""),
            ...(authorization ? { headers: { authorization } } : {}),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setMessage({ kind: "error", text: body.error ?? "注册失败" });
          return;
        }
        setMessage({ kind: "ok", text: "已注册" });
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
        <Label htmlFor="source-name">源名称</Label>
        <Input id="source-name" name="name" required placeholder="示例源" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="transport">传输</Label>
        <select id="transport" name="transport" className="h-9 rounded-md border bg-background px-3 text-sm">
          <option value="http">http</option>
          <option value="sse">sse</option>
        </select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="source-url">地址</Label>
        <Input id="source-url" name="url" type="url" required placeholder="http://127.0.0.1:8090/mcp" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="authorization">鉴权头（可选）</Label>
        <Input id="authorization" name="authorization" placeholder="Bearer ..." autoComplete="off" />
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
          注册源
        </Button>
      </div>
    </form>
  );
}
