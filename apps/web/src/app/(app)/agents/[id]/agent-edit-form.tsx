"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SectionTitle } from "@/components/section-title";
import { AgentDeleteDialog } from "./agent-delete-dialog";

import type { AgentView } from "@/lib/server/agents";

type Provider = { id: string; name: string; models: Array<{ id: string }> };
type Mount = { id: string; name: string; sensitive?: boolean };

// Radix Select 不接受空串：没有回退模型时用这个占位值
const NO_FALLBACK = "none";
const fallbackValue = (providerId: string | null, model: string | null) => (providerId && model ? `${providerId}|${model}` : NO_FALLBACK);

function PolicyField({ label, name, defaultValue, min, placeholder }: { label: string; name: string; defaultValue: number | ""; min: number; placeholder?: string }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={`edit-${name}`}>{label}</Label>
      <Input id={`edit-${name}`} name={name} type="number" defaultValue={defaultValue} min={min} required={placeholder === undefined} placeholder={placeholder} />
    </div>
  );
}

export function AgentEditForm({
  agent,
  providers,
  tools,
  skills,
  subagents,
}: {
  agent: AgentView;
  providers: Provider[];
  tools: Mount[];
  skills: Mount[];
  subagents: Array<{ id: string; name: string; description: string; prodVersion: number }>;
}) {
  const router = useRouter();
  const [providerId, setProviderId] = useState(agent.providerId);
  const [model, setModel] = useState(agent.model);
  const [fallback, setFallback] = useState(fallbackValue(agent.fallbackProviderId, agent.fallbackModel));
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // 换供应商后模型列表变化：模型落到该供应商的第一个
  function changeProvider(nextId: string) {
    setProviderId(nextId);
    setModel(providers.find((p) => p.id === nextId)?.models[0]?.id ?? "");
  }

  function onSave(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget.form!);
    const policy = {
      maxSteps: Number(fd.get("maxSteps")),
      timeoutMs: Number(fd.get("timeoutMs")),
      perToolTimeoutMs: Number(fd.get("perToolTimeoutMs")),
      maxRetries: Number(fd.get("maxRetries")),
      tokenBudget: fd.get("tokenBudget") === "" ? null : Number(fd.get("tokenBudget")),
      approvalTimeoutMinutes: fd.get("approvalTimeoutMinutes") === "" ? null : Number(fd.get("approvalTimeoutMinutes")),
    };
    const [fallbackProviderId, fallbackModel] = fallback === NO_FALLBACK ? [null, null] : fallback.split("|");
    setMessage(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch(`/api/agents/${agent.id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: String(fd.get("name") ?? ""),
            description: String(fd.get("description") ?? ""),
            systemPrompt: String(fd.get("systemPrompt") ?? ""),
            providerId,
            model,
            fallbackProviderId,
            fallbackModel,
            toolIds: fd.getAll("toolIds").map(String),
            skillIds: fd.getAll("skillIds").map(String),
            subagentIds: fd.getAll("subagentIds").map(String),
            policy,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setMessage(res.ok ? { kind: "ok", text: "已保存" } : { kind: "error", text: body.error ?? "保存失败" });
        if (res.ok) router.refresh();
      } finally {
        setBusy(false);
      }
    })();
  }

  function onCopy() {
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch(`/api/agents/${agent.id}/copy`, { method: "POST" });
        const body = (await res.json().catch(() => ({}))) as { agent?: { id: string }; error?: string };
        if (res.ok && body.agent) {
          router.push(`/agents/${body.agent.id}`);
          return;
        }
        setMessage({ kind: "error", text: body.error ?? "复制失败" });
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-8">
      <section className="grid gap-4">
        <SectionTitle>基本信息</SectionTitle>
        <Card className="gap-6 px-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="edit-name">名称</Label>
              <Input id="edit-name" name="name" defaultValue={agent.name} required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-description">描述</Label>
              <Input id="edit-description" name="description" defaultValue={agent.description} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-prompt">系统提示</Label>
            <Textarea id="edit-prompt" name="systemPrompt" rows={8} spellCheck={false} defaultValue={agent.systemPrompt} className="min-h-32 font-mono" />
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="edit-provider">供应商</Label>
              <Select value={providerId} onValueChange={changeProvider}>
                <SelectTrigger id="edit-provider" className="w-full">
                  <SelectValue />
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
              <Label htmlFor="edit-model">模型</Label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="edit-model" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {providers
                    .find((p) => p.id === providerId)
                    ?.models.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.id}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-fallback">回退模型</Label>
              <Select value={fallback} onValueChange={setFallback}>
                <SelectTrigger id="edit-fallback" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_FALLBACK}>无</SelectItem>
                  {providers.flatMap((p) =>
                    p.models.map((m) => (
                      <SelectItem key={`${p.id}|${m.id}`} value={`${p.id}|${m.id}`}>
                        {p.name} / {m.id}
                      </SelectItem>
                    )),
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>
        </Card>
      </section>

      <section className="grid gap-4">
        <SectionTitle>挂载</SectionTitle>
        <Card className="gap-6 px-6 md:grid md:grid-cols-3">
          <div className="grid content-start gap-3">
            <span className="text-sm font-medium">工具</span>
            {tools.length === 0 ? <p className="text-sm text-muted-foreground">工具库为空。</p> : null}
            {tools.length > 0 ? (
              <div className="grid max-h-72 content-start gap-3 overflow-y-auto pr-1">
                {tools.map((t) => (
                  <div key={t.id} className="flex items-start gap-3">
                    <Checkbox id={`edit-tool-${t.id}`} name="toolIds" value={t.id} defaultChecked={agent.toolIds.includes(t.id)} className="mt-0.5" />
                    <Label htmlFor={`edit-tool-${t.id}`} className="font-normal">
                      {t.name}
                      {t.sensitive ? <span className="text-muted-foreground">（敏感，结果不入 trace）</span> : null}
                    </Label>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="grid content-start gap-3">
            <span className="text-sm font-medium">Skills</span>
            {skills.length === 0 ? <p className="text-sm text-muted-foreground">Skill 库为空。</p> : null}
            {skills.length > 0 ? (
              <div className="grid max-h-72 content-start gap-3 overflow-y-auto pr-1">
                {skills.map((s) => (
                  <div key={s.id} className="flex items-start gap-3">
                    <Checkbox id={`edit-skill-${s.id}`} name="skillIds" value={s.id} defaultChecked={agent.skillIds.includes(s.id)} className="mt-0.5" />
                    <Label htmlFor={`edit-skill-${s.id}`} className="font-normal">
                      {s.name}
                    </Label>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div className="grid content-start gap-3">
            <span className="text-sm font-medium">子智能体</span>
            {subagents.length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无其他已发布的智能体。</p>
            ) : (
              <div className="grid max-h-72 content-start gap-3 overflow-y-auto pr-1">
                {subagents.map((sub) => (
                  <div key={sub.id} className="flex items-start gap-3">
                    <Checkbox
                      id={`edit-subagent-${sub.id}`}
                      name="subagentIds"
                      value={sub.id}
                      defaultChecked={agent.subagentIds.includes(sub.id)}
                      className="mt-0.5"
                    />
                    <Label htmlFor={`edit-subagent-${sub.id}`} className="font-normal">
                      {sub.name}
                      <span className="text-muted-foreground">（v{sub.prodVersion}）</span>
                    </Label>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      </section>

      <section className="grid gap-4">
        <SectionTitle>运行策略</SectionTitle>
        <Card className="gap-6 px-6 sm:grid sm:grid-cols-2 lg:grid-cols-5">
          <PolicyField label="最大步数" name="maxSteps" defaultValue={agent.policy.maxSteps} min={1} />
          <PolicyField label="超时（毫秒）" name="timeoutMs" defaultValue={agent.policy.timeoutMs} min={1000} />
          <PolicyField label="单个工具超时（毫秒）" name="perToolTimeoutMs" defaultValue={agent.policy.perToolTimeoutMs} min={100} />
          <PolicyField label="最大重试次数" name="maxRetries" defaultValue={agent.policy.maxRetries} min={0} />
          <PolicyField label="Token 预算" name="tokenBudget" defaultValue={agent.policy.tokenBudget ?? ""} min={1} placeholder="不限" />
          <PolicyField label="审批超时（分钟）" name="approvalTimeoutMinutes" defaultValue={agent.policy.approvalTimeoutMinutes ?? ""} min={1} placeholder="不限" />
        </Card>
      </section>

      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="button" disabled={busy} onClick={onSave}>
          保存
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCopy}>
          复制
        </Button>
        <AgentDeleteDialog agentId={agent.id} name={agent.name} />
      </div>
    </form>
  );
}
