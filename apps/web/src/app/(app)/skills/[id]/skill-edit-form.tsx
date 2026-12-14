"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Streamdown } from "streamdown";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

export function SkillEditForm({ skillId, name: initialName, body: initialBody }: { skillId: string; name: string; body: string }) {
  const router = useRouter();
  const uid = useId();
  const [name, setName] = useState(initialName);
  const [body, setBody] = useState(initialBody);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch(`/api/skills/${skillId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, body }),
        });
        const parsed = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(parsed.error ?? "保存失败");
          return;
        }
        toast.success(`已保存「${name}」`);
        router.refresh();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6" onSubmit={onSave}>
      <div className="grid gap-2 sm:max-w-md">
        <Label htmlFor={`skill-name-${uid}`}>名称</Label>
        <Input id={`skill-name-${uid}`} value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <Tabs defaultValue="edit" className="gap-3">
        <TabsList>
          <TabsTrigger value="edit">编辑</TabsTrigger>
          <TabsTrigger value="preview">预览</TabsTrigger>
        </TabsList>
        <TabsContent value="edit" className="grid gap-2">
          <Label htmlFor={`skill-body-${uid}`}>正文</Label>
          <Textarea
            id={`skill-body-${uid}`}
            rows={18}
            spellCheck={false}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="min-h-96 font-mono text-sm"
          />
        </TabsContent>
        <TabsContent value="preview" className="chat-markdown min-h-24 rounded-lg border p-4">
          {body.trim() ? <Streamdown mode="static">{body}</Streamdown> : <p className="text-sm text-muted-foreground">（正文为空）</p>}
        </TabsContent>
      </Tabs>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy}>
          保存
        </Button>
      </div>
    </form>
  );
}
