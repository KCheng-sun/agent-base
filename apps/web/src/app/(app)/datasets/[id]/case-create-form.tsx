"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export function CaseCreateForm({
  datasetId,
  onCreated,
  onCancel,
}: {
  datasetId: string;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [expected, setExpected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/datasets/${datasetId}/cases`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input, expected: expected.trim() || null }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "添加用例失败");
        return;
      }
      toast.success("已添加用例");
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
        <Label htmlFor="case-input">输入</Label>
        <Textarea
          id="case-input"
          className="max-h-40 overflow-y-auto"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          required
          placeholder="填写要发给智能体的用户消息"
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="case-expected">参考答案（可选）</Label>
        <Textarea
          id="case-expected"
          className="max-h-40 overflow-y-auto"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          placeholder="供评审模型对照的理想回答要点"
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
          添加
        </Button>
      </div>
    </form>
  );
}
