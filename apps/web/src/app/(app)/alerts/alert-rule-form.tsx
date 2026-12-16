"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { alertMetricSchema, webhookKindSchema } from "@agent-base/core";

export interface AlertRuleOption {
  id: string;
  name: string;
}

export interface AlertRuleFormValues {
  name: string;
  agentId: string | null;
  windowMinutes: number;
  metric: (typeof alertMetricSchema)["options"][number];
  threshold: number;
  webhookKind: (typeof webhookKindSchema)["options"][number];
  webhookUrl: string;
  enabled: boolean;
}

export function AlertRuleForm({
  agents,
  initial,
  onSubmitUrl,
  onSaved,
  onCancel,
}: {
  agents: AlertRuleOption[];
  initial?: Partial<AlertRuleFormValues>;
  onSubmitUrl: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [agentId, setAgentId] = useState<string>(initial?.agentId ?? "all");
  const [windowMinutes, setWindowMinutes] = useState(String(initial?.windowMinutes ?? 60));
  const [metric, setMetric] = useState<AlertRuleFormValues["metric"]>(initial?.metric ?? "error_rate");
  const [threshold, setThreshold] = useState(String(initial?.threshold ?? 0.2));
  const [webhookKind, setWebhookKind] = useState<AlertRuleFormValues["webhookKind"]>(initial?.webhookKind ?? "slack");
  const [webhookUrl, setWebhookUrl] = useState(initial?.webhookUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body = {
        name,
        agentId: agentId === "all" ? null : agentId,
        windowMinutes: Number(windowMinutes),
        metric,
        threshold: Number(threshold),
        webhookKind,
        webhookUrl,
      };
      const res = await fetch(onSubmitUrl, {
        method: initial ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { error?: string; fields?: Array<{ path: string; message: string }> } | null;
      if (!res.ok) {
        const fieldMsg = data?.fields?.map((f) => f.message).join("；");
        setError(fieldMsg ?? data?.error ?? "保存失败");
        return;
      }
      toast.success(initial ? `已保存「${name.trim()}」` : `已创建告警规则「${name.trim()}」`);
      onSaved();
      router.refresh();
    } catch {
      setError("请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  const thresholdHint =
    metric === "error_rate"
      ? "0–1 之间的小数，例如 0.2 表示错误率超过 20%"
      : metric === "p95_latency"
        ? "单位毫秒，例如 3000 表示 p95 延迟超过 3 秒"
        : metric === "approval_waiting"
          ? "不小于 0 的整数：待审批运行条数超过该值即通知，0 表示一出现待审批就通知（不看时间窗）"
          : "0–4 之间，表示评审均分环比下降超过该值（1–5 分制）";

  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2">
        <Label htmlFor="alert-name">规则名称</Label>
        <Input id="alert-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="例如：退款助手错误率" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="alert-agent">作用范围</Label>
        <Select value={agentId} onValueChange={setAgentId}>
          <SelectTrigger id="alert-agent" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全平台</SelectItem>
            {agents.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="alert-window">时间窗（分钟）</Label>
        <Input id="alert-window" type="number" min={5} max={10080} step={5} value={windowMinutes} onChange={(e) => setWindowMinutes(e.target.value)} required disabled={metric === "approval_waiting"} />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="alert-metric">指标</Label>
        <Select value={metric} onValueChange={(v) => setMetric(v as AlertRuleFormValues["metric"])}>
          <SelectTrigger id="alert-metric" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="error_rate">错误率</SelectItem>
            <SelectItem value="p95_latency">p95 延迟</SelectItem>
            <SelectItem value="judge_score_drop">评审均分下降</SelectItem>
            <SelectItem value="approval_waiting">待审批运行数</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="alert-threshold">阈值</Label>
        <Input id="alert-threshold" type="number" step="any" value={threshold} onChange={(e) => setThreshold(e.target.value)} required />
        <p className="text-xs text-muted-foreground">{thresholdHint}</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="alert-webhook-kind">通知渠道</Label>
        <Select value={webhookKind} onValueChange={(v) => setWebhookKind(v as AlertRuleFormValues["webhookKind"])}>
          <SelectTrigger id="alert-webhook-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="slack">Slack</SelectItem>
            <SelectItem value="wecom">企业微信</SelectItem>
            <SelectItem value="dingtalk">钉钉</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="alert-webhook-url">Webhook 地址</Label>
        <Input id="alert-webhook-url" type="url" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} required placeholder="https://hooks.slack.com/services/…" />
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
        <Button type="submit" disabled={busy}>
          {initial ? "保存" : "创建"}
        </Button>
      </div>
    </form>
  );
}
