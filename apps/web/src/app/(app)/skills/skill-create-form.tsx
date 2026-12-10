"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function SkillCreateForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const router = useRouter();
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
        const res = await fetch("/api/skills", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, body: String(fd.get("body") ?? "") }),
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
    <form className="grid gap-6" onSubmit={onCreate}>
      <div className="grid gap-2">
        <Label htmlFor="skill-name">名称</Label>
        <Input id="skill-name" name="name" required placeholder="refund_policy" className="font-mono" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="skill-body">正文（markdown，注入系统提示）</Label>
        <Textarea id="skill-body" name="body" rows={10} required spellCheck={false} placeholder={"# 退款政策\n\n7 天内可退。"} className="min-h-40 font-mono" />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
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
