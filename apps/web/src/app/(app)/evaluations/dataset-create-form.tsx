"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function DatasetCreateForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/datasets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, description }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "创建用例集失败");
        return;
      }
      toast.success(`已创建用例集「${name.trim()}」`);
      onCreated();
      router.refresh();
    } catch {
      setError("请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="dataset-name">名称</Label>
        <Input id="dataset-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="例如：退款政策基准集" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="dataset-desc">说明（可选）</Label>
        <Textarea
          id="dataset-desc"
          className="max-h-40 overflow-y-auto"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="记录这套用例覆盖的业务场景"
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button type="submit" disabled={busy}>
          创建
        </Button>
      </div>
    </form>
  );
}
