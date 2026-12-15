"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export function RunToCaseForm({
  runId,
  runInput,
  datasets,
  onSaved,
  onCancel,
}: {
  runId: string;
  runInput: string;
  datasets: Array<{ id: string; name: string }>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [datasetId, setDatasetId] = useState(datasets[0]?.id ?? "");
  const [expected, setExpected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/runs/${runId}/to-case`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ datasetId, expected: expected.trim() || null }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "转入用例集失败");
        return;
      }
      toast.success("已保存为用例");
      onSaved();
    } catch {
      setError("请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="to-case-dataset">目标用例集</Label>
        <Select value={datasetId} onValueChange={setDatasetId}>
          <SelectTrigger id="to-case-dataset" className="w-full">
            <SelectValue placeholder="选择用例集" />
          </SelectTrigger>
          <SelectContent>
            {datasets.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {d.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="to-case-input">用例输入（来自本次运行）</Label>
        <Textarea id="to-case-input" className="max-h-40 overflow-y-auto" value={runInput} readOnly />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="to-case-expected">参考答案（可选）</Label>
        <Textarea
          id="to-case-expected"
          className="max-h-40 overflow-y-auto"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          placeholder="填写期望回答要点"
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
        <Button type="submit" disabled={busy || !datasetId}>
          保存
        </Button>
      </div>
    </form>
  );
}
