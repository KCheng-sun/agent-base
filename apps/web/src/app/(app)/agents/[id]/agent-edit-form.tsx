"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { AgentView } from "@/lib/server/agents";

type Provider = { id: string; name: string; models: Array<{ id: string }> };
type Mount = { id: string; name: string; sensitive?: boolean };

const fallbackValue = (providerId: string | null, model: string | null) =>
  providerId && model ? `${providerId}|${model}` : "";

export function AgentEditForm({ agent, providers, tools, skills }: { agent: AgentView; providers: Provider[]; tools: Mount[]; skills: Mount[] }) {
  const router = useRouter();
  const [providerId, setProviderId] = useState(agent.providerId);
  const provider = providers.find((p) => p.id === providerId)!;
  const [fallback, setFallback] = useState(fallbackValue(agent.fallbackProviderId, agent.fallbackModel));
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  function onSave(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    const form = e.currentTarget.form!;
    const fd = new FormData(form);
    const policy = {
      maxSteps: Number(fd.get("maxSteps")),
      timeoutMs: Number(fd.get("timeoutMs")),
      perToolTimeoutMs: Number(fd.get("perToolTimeoutMs")),
      maxRetries: Number(fd.get("maxRetries")),
      tokenBudget: fd.get("tokenBudget") === "" ? null : Number(fd.get("tokenBudget")),
    };
    const [fallbackProviderId, fallbackModel] = fallback ? fallback.split("|") : [null, null];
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
            model: String(fd.get("model") ?? ""),
            fallbackProviderId,
            fallbackModel,
            toolIds: fd.getAll("toolIds").map(String),
            skillIds: fd.getAll("skillIds").map(String),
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

  function onAction(action: "copy" | "delete") {
    setBusy(true);
    void (async () => {
      try {
        if (action === "copy") {
          const res = await fetch(`/api/agents/${agent.id}/copy`, { method: "POST" });
          const body = (await res.json().catch(() => ({}))) as { agent?: { id: string }; error?: string };
          if (res.ok && body.agent) {
            router.push(`/agents/${body.agent.id}`);
            return;
          }
          setMessage({ kind: "error", text: body.error ?? "复制失败" });
        } else if (confirm("删除后不再出现在列表中，API key 立即失效。确认删除？")) {
          const res = await fetch(`/api/agents/${agent.id}`, { method: "DELETE" });
          if (res.ok) {
            router.push("/agents");
            return;
          }
          setMessage({ kind: "error", text: "删除失败" });
        }
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6 rounded-lg border p-4">
      <div className="grid gap-4 md:grid-cols-2">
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
        <textarea
          id="edit-prompt"
          name="systemPrompt"
          rows={6}
          spellCheck={false}
          defaultValue={agent.systemPrompt}
          className="rounded-md border bg-background px-3 py-2 font-mono text-sm"
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="edit-provider">供应商</Label>
          <select
            id="edit-provider"
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-model">模型</Label>
          <select id="edit-model" name="model" defaultValue={agent.model} className="rounded-md border bg-background px-3 py-2 text-sm" required>
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="edit-fallback-provider">回退模型</Label>
          <select
            id="edit-fallback-provider"
            value={fallback}
            onChange={(e) => setFallback(e.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          >
            <option value="">无</option>
            {providers.flatMap((p) =>
              p.models.map((m) => (
                <option key={`${p.id}|${m.id}`} value={`${p.id}|${m.id}`}>
                  {p.name} / {m.id}
                </option>
              )),
            )}
          </select>
        </div>
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">挂载工具</span>
        {tools.length === 0 ? <p className="text-sm text-muted-foreground">工具库为空。</p> : null}
        <div className="grid gap-1">
          {tools.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="toolIds" value={t.id} defaultChecked={agent.toolIds.includes(t.id)} />
              {t.name}
              {t.sensitive ? <span className="text-xs text-muted-foreground">（敏感，结果不入 trace）</span> : null}
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">挂载 skills</span>
        {skills.length === 0 ? <p className="text-sm text-muted-foreground">Skill 库为空。</p> : null}
        <div className="grid gap-1">
          {skills.map((s) => (
            <label key={s.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="skillIds" value={s.id} defaultChecked={agent.skillIds.includes(s.id)} />
              {s.name}
            </label>
          ))}
        </div>
      </div>
      <fieldset className="grid gap-4 md:grid-cols-5">
        <legend className="text-sm font-medium">运行策略</legend>
        <div className="grid gap-2">
          <Label htmlFor="edit-max-steps">maxSteps</Label>
          <Input id="edit-max-steps" name="maxSteps" type="number" defaultValue={agent.policy.maxSteps} min={1} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-timeout">timeoutMs</Label>
          <Input id="edit-timeout" name="timeoutMs" type="number" defaultValue={agent.policy.timeoutMs} min={1000} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-tool-timeout">perToolTimeoutMs</Label>
          <Input id="edit-tool-timeout" name="perToolTimeoutMs" type="number" defaultValue={agent.policy.perToolTimeoutMs} min={100} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-retries">maxRetries</Label>
          <Input id="edit-retries" name="maxRetries" type="number" defaultValue={agent.policy.maxRetries} min={0} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-token-budget">tokenBudget</Label>
          <Input id="edit-token-budget" name="tokenBudget" type="number" defaultValue={agent.policy.tokenBudget ?? ""} placeholder="不限" min={1} />
        </div>
      </fieldset>
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      ) : null}
      <div className="flex gap-3">
        <Button type="button" disabled={busy} onClick={onSave}>
          保存
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onAction("copy")}>
          复制
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => onAction("delete")}>
          删除
        </Button>
      </div>
    </form>
  );
}
