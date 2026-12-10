"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function SkillEditor({ skillId, body }: { skillId: string; body: string }) {
  const router = useRouter();
  const [text, setText] = useState(body);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function onSave(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    void (async () => {
      try {
        const res = await fetch(`/api/skills/${skillId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ body: text }),
        });
        const parsed = (await res.json().catch(() => ({}))) as { error?: string };
        setMessage(res.ok ? "已保存" : (parsed.error ?? "保存失败"));
        if (res.ok) router.refresh();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-2">
      <Label htmlFor={`body-${skillId}`}>正文编辑</Label>
      <Textarea
        id={`body-${skillId}`}
        rows={6}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="font-mono"
      />
      <div className="flex items-center gap-3">
        <Button type="button" disabled={busy} onClick={onSave}>
          保存正文
        </Button>
        {message ? <span role="status" className="text-sm text-muted-foreground">{message}</span> : null}
      </div>
    </form>
  );
}
