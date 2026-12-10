"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { transportLabel } from "@/lib/ui/labels";

const TRANSPORTS = ["http", "sse"];

export function McpSourceForm({ onRegistered, onCancel }: { onRegistered: () => void; onCancel: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onRegister(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const name = String(fd.get("name") ?? "");
    const authorization = String(fd.get("authorization") ?? "").trim();
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/tool-sources", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            transport: String(fd.get("transport") ?? "http"),
            url: String(fd.get("url") ?? ""),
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
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="source-name">源名称</Label>
        <Input id="source-name" name="name" required placeholder="示例源" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="transport">传输</Label>
        <Select name="transport" defaultValue="http">
          <SelectTrigger id="transport" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TRANSPORTS.map((t) => (
              <SelectItem key={t} value={t}>
                {transportLabel(t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="source-url">地址</Label>
        <Input id="source-url" name="url" type="url" required placeholder="http://127.0.0.1:8090/mcp" />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="authorization">鉴权头（可选）</Label>
        <Input id="authorization" name="authorization" placeholder="Bearer ..." autoComplete="off" />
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
