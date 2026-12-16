"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { DEFAULT_JUDGE_RUBRIC } from "@agent-base/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export interface EvalAgentOption {
  id: string;
  name: string;
  providerId: string;
  model: string;
  versions: Array<{ id: string; version: number; isProduction: boolean }>;
}

export interface EvalDatasetOption {
  id: string;
  name: string;
  caseCount: number;
}

export interface EvalProviderOption {
  id: string;
  name: string;
  models: Array<{ id: string }>;
}

export function EvaluationCreateForm({
  agents,
  datasets,
  providers,
  onCreated,
  onCancel,
}: {
  agents: EvalAgentOption[];
  datasets: EvalDatasetOption[];
  providers: EvalProviderOption[];
  onCreated: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const initialAgent = agents[0];
  const [kind, setKind] = useState<"offline" | "online">("offline");
  const [name, setName] = useState("");
  const [agentId, setAgentId] = useState(initialAgent?.id ?? "");
  const [versionId, setVersionId] = useState(
    initialAgent?.versions.find((v) => v.isProduction)?.id ?? initialAgent?.versions[0]?.id ?? "",
  );
  const [datasetId, setDatasetId] = useState(datasets[0]?.id ?? "");
  const [sampleRate, setSampleRate] = useState("0.2");
  const [judgeProviderId, setJudgeProviderId] = useState(initialAgent?.providerId ?? providers[0]?.id ?? "");
  const [judgeModel, setJudgeModel] = useState(initialAgent?.model ?? providers[0]?.models[0]?.id ?? "");
  const [rubric, setRubric] = useState(DEFAULT_JUDGE_RUBRIC);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedAgent = agents.find((a) => a.id === agentId);
  const selectedDataset = datasets.find((d) => d.id === datasetId);
  const selectedJudgeProvider = providers.find((p) => p.id === judgeProviderId);

  function handleAgentChange(nextId: string) {
    setAgentId(nextId);
    const a = agents.find((x) => x.id === nextId);
    setVersionId(a?.versions.find((v) => v.isProduction)?.id ?? a?.versions[0]?.id ?? "");
    if (a) {
      setJudgeProviderId(a.providerId);
      setJudgeModel(a.model);
    }
  }

  function handleJudgeProviderChange(nextProviderId: string) {
    setJudgeProviderId(nextProviderId);
    const p = providers.find((x) => x.id === nextProviderId);
    setJudgeModel(p?.models[0]?.id ?? "");
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload =
        kind === "offline"
          ? {
              kind,
              name,
              agentId,
              versionId,
              datasetId,
              judge: { providerId: judgeProviderId, model: judgeModel },
              rubric,
            }
          : {
              kind,
              name,
              agentId,
              sampleRate: Number(sampleRate),
              judge: { providerId: judgeProviderId, model: judgeModel },
              rubric,
            };
      const res = await fetch("/api/evaluations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error ?? "创建评测失败");
        return;
      }
      toast.success(`已创建评测「${name.trim()}」`);
      onCreated();
      router.refresh();
    } catch {
      setError("请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="eval-name">评测名称</Label>
        <Input id="eval-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="例如：退款助手 v2 回归" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="eval-kind">评测类型</Label>
        <Select value={kind} onValueChange={(v) => setKind(v as "offline" | "online")}>
          <SelectTrigger id="eval-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="offline">离线评测</SelectItem>
            <SelectItem value="online">在线抽样</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="eval-agent">智能体</Label>
        <Select value={agentId} onValueChange={handleAgentChange}>
          <SelectTrigger id="eval-agent" className="w-full">
            <SelectValue placeholder="选择智能体" />
          </SelectTrigger>
          <SelectContent>
            {agents.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {kind === "offline" ? (
        <>
          <div className="grid gap-2">
            <Label htmlFor="eval-version">智能体版本</Label>
            <Select value={versionId} onValueChange={setVersionId}>
              <SelectTrigger id="eval-version" className="w-full">
                <SelectValue placeholder="选择已发布版本" />
              </SelectTrigger>
              <SelectContent>
                {(selectedAgent?.versions ?? []).map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    v{v.version}
                    {v.isProduction ? "（生产）" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="eval-dataset">用例集</Label>
            <Select value={datasetId} onValueChange={setDatasetId}>
              <SelectTrigger id="eval-dataset" className="w-full">
                <SelectValue placeholder="选择用例集" />
              </SelectTrigger>
              <SelectContent>
                {datasets.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}（{d.caseCount} 条用例）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedDataset ? (
              <p className="text-xs text-muted-foreground">
                将对 {selectedDataset.caseCount} 条用例分别发起运行并评审，预计至少 {selectedDataset.caseCount * 2} 次模型调用。
              </p>
            ) : null}
          </div>
        </>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="eval-sample-rate">抽样比例（0.01–1）</Label>
          <Input
            id="eval-sample-rate"
            type="number"
            min="0.01"
            max="1"
            step="0.01"
            value={sampleRate}
            onChange={(e) => setSampleRate(e.target.value)}
            required
          />
        </div>
      )}

      <div className="grid gap-2">
        <Label htmlFor="eval-judge-provider">评审模型供应商</Label>
        <Select value={judgeProviderId} onValueChange={handleJudgeProviderChange}>
          <SelectTrigger id="eval-judge-provider" className="w-full">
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
        <Label htmlFor="eval-judge-model">评审模型</Label>
        <Select value={judgeModel} onValueChange={setJudgeModel}>
          <SelectTrigger id="eval-judge-model" className="w-full">
            <SelectValue placeholder="选择模型" />
          </SelectTrigger>
          <SelectContent>
            {(selectedJudgeProvider?.models ?? []).map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="eval-rubric">评分标准</Label>
        <Textarea
          id="eval-rubric"
          className="max-h-40 overflow-y-auto"
          value={rubric}
          onChange={(e) => setRubric(e.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive sm:col-span-2">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button
          type="submit"
          disabled={busy || !agentId || !judgeProviderId || !judgeModel || (kind === "offline" && (!versionId || !datasetId))}
        >
          创建
        </Button>
      </div>
    </form>
  );
}
