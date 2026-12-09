"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SkillCreateForm() {
  const router = useRouter();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function onCreate(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const form = e.currentTarget.form!;
    const fd = new FormData(form);
    setMessage(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch("/api/skills", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: String(fd.get("name") ?? ""), body: String(fd.get("body") ?? "") }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setMessage({ kind: "error", text: body.error ?? "创建失败" });
          return;
        }
        setMessage({ kind: "ok", text: "已创建" });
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
        <Label htmlFor="skill-name">名称</Label>
        <Input id="skill-name" name="name" required placeholder="refund_policy" />
      </div>
      <div className="grid gap-2 md:col-span-2">
        <Label htmlFor="skill-body">正文（markdown，注入系统提示）</Label>
        <textarea
          id="skill-body"
          name="body"
          rows={6}
          required
          spellCheck={false}
          placeholder="# 退款政策&#10;&#10;7 天内可退。"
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
        <Button type="button" disabled={busy} onClick={onCreate}>
          创建
        </Button>
      </div>
    </form>
  );
}
