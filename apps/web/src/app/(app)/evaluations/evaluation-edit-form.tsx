"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { EvalProviderOption } from "./evaluation-create-form";

export interface EditableEvaluation {
  id: string;
  name: string;
  kind: "offline" | "online";
  rubric: string;
  judge: { providerId: string; model: string };
  sampleRate: number | null;
}

/** 编辑评测（design D3）：都可改名；评分标准 / judge / 抽样率只有在线评测能改。 */
export function EvaluationEditForm({
  evaluation,
  providers,
  onSaved,
  onCancel,
}: {
  evaluation: EditableEvaluation;
  providers: EvalProviderOption[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const online = evaluation.kind === "online";
  const [name, setName] = useState(evaluation.name);
  const [rubric, setRubric] = useState(evaluation.rubric);
  const [sampleRate, setSampleRate] = useState(String(evaluation.sampleRate ?? 0.2));
  const [judgeProviderId, setJudgeProviderId] = useState(evaluation.judge.providerId);
  const [judgeModel, setJudgeModel] = useState(evaluation.judge.model);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const judgeProvider = providers.find((p) => p.id === judgeProviderId);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload = online
        ? { name, rubric, sampleRate: Number(sampleRate), judge: { providerId: judgeProviderId, model: judgeModel } }
        : { name };
      const res = await fetch(`/api/evaluations/${evaluation.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "保存失败");
        return;
      }
      toast.success(`已保存评测「${name.trim()}」`);
      onSaved();
      router.refresh();
    } catch {
      setError("请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="eval-edit-name">评测名称</Label>
        <Input id="eval-edit-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </div>
      {!online ? <p className="text-xs text-muted-foreground sm:col-span-2">离线评测已结束，只能改名；评分标准与评审模型以发起时为准。</p> : (
        <>
          <div className="grid gap-2">
            <Label htmlFor="eval-edit-sample-rate">抽样比例（0.01–1）</Label>
            <Input id="eval-edit-sample-rate" type="number" min="0.01" max="1" step="0.01" value={sampleRate} onChange={(e) => setSampleRate(e.target.value)} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="eval-edit-judge-provider">评审模型供应商</Label>
            <Select
              value={judgeProviderId}
              onValueChange={(v) => {
                setJudgeProviderId(v);
                setJudgeModel(providers.find((p) => p.id === v)?.models[0]?.id ?? "");
              }}
            >
              <SelectTrigger id="eval-edit-judge-provider" className="w-full">
                <SelectValue placeholder="选择供应商" />
              </SelectTrigger>
              <SelectContent>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="eval-edit-judge-model">评审模型</Label>
            <Select value={judgeModel} onValueChange={setJudgeModel}>
              <SelectTrigger id="eval-edit-judge-model" className="w-full">
                <SelectValue placeholder="选择模型" />
              </SelectTrigger>
              <SelectContent>
                {(judgeProvider?.models ?? []).map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="eval-edit-rubric">评分标准</Label>
            <Textarea id="eval-edit-rubric" className="max-h-40 overflow-y-auto" value={rubric} onChange={(e) => setRubric(e.target.value)} />
            <p className="text-xs text-muted-foreground">修改后对之后的抽样打分生效。</p>
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive sm:col-span-2">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button type="submit" disabled={busy || (online && (!judgeProviderId || !judgeModel))}>
          保存
        </Button>
      </div>
    </form>
  );
}
