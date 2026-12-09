"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface AgentOption {
  id: string;
  name: string;
}

interface StepItem {
  seq: number;
  type: string;
}

interface Turn {
  role: "user" | "assistant";
  text: string;
  steps: StepItem[];
}

const VERSION_DRAFT = "draft";

export function PlaygroundConsole({ agents }: { agents: AgentOption[] }) {
  const [agentId, setAgentId] = useState(agents[0]?.id ?? "");
  const [version, setVersion] = useState<string>(VERSION_DRAFT);
  const [versions, setVersions] = useState<Array<{ id: string; version: number }>>([]);
  const [input, setInput] = useState("");
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;

  useEffect(() => {
    if (!agentId) return;
    setVersion(VERSION_DRAFT);
    setVersions([]);
    fetch(`/api/agents/${agentId}/versions`)
      .then((res) => (res.ok ? res.json() : { versions: [] }))
      .then((body: { versions?: Array<{ id: string; version: number }> }) => setVersions(body.versions ?? []))
      .catch(() => setVersions([]));
  }, [agentId]);

  const send = useCallback(async () => {
    const message = input.trim();
    if (!message || !agentId || busy) return;
    setInput("");
    setBusy(true);
    setTurns((prev) => [...prev, { role: "user", text: message, steps: [] }, { role: "assistant", text: "", steps: [] }]);
    try {
      const startRes = await fetch("/api/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId,
          message,
          sessionId: sessionRef.current,
          ...(version !== VERSION_DRAFT ? { version: Number(version) } : {}),
        }),
      });
      if (!startRes.ok) throw new Error(`发起运行失败（${startRes.status}）`);
      const { runId } = (await startRes.json()) as { runId: string };
      const eventsRes = await fetch(`/v1/runs/${runId}/events`, { headers: { accept: "text/event-stream" } });
      if (!eventsRes.ok || !eventsRes.body) throw new Error(`事件流失败（${eventsRes.status}）`);
      const reader = eventsRes.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const chunk = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const ev = /^event: (.*)$/m.exec(chunk)?.[1];
          const raw = /^data: (.*)$/m.exec(chunk)?.[1];
          if (!ev || !raw) continue;
          const data = JSON.parse(raw) as Record<string, unknown>;
          if (ev === "delta") {
            const text = String(data["text"] ?? "");
            setTurns((prev) => {
              const next = [...prev];
              const last = next[next.length - 1]!;
              next[next.length - 1] = { ...last, text: last.text + text };
              return next;
            });
          } else if (ev === "step") {
            const step = { seq: Number(data["seq"]), type: String(data["type"]) };
            setTurns((prev) => {
              const next = [...prev];
              const last = next[next.length - 1]!;
              next[next.length - 1] = { ...last, steps: [...last.steps, step] };
              return next;
            });
          }
          // status 事件仅用于终态判断，界面随流结束自动完成
        }
      }
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      setTurns((prev) => {
        const next = [...prev];
        const last = next[next.length - 1]!;
        next[next.length - 1] = { ...last, text: last.text || `（出错：${reason}）` };
        return next;
      });
    } finally {
      setBusy(false);
    }
  }, [agentId, busy, input, version]);

  const newConversation = () => {
    setTurns([]);
    setSessionId(crypto.randomUUID());
    setInput("");
  };

  if (agents.length === 0) {
    return <p className="mt-8 text-sm text-muted-foreground">还没有智能体，先去「智能体」页创建一个。</p>;
  }

  return (
    <section className="mt-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="pg-agent" className="text-sm">
          智能体
        </label>
        <select
          id="pg-agent"
          aria-label="智能体"
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
          className="rounded-md border bg-background px-2 py-1 text-sm"
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <label htmlFor="pg-version" className="text-sm">
          配置
        </label>
        <select
          id="pg-version"
          aria-label="配置版本"
          value={version}
          onChange={(e) => setVersion(e.target.value)}
          className="rounded-md border bg-background px-2 py-1 text-sm"
        >
          <option value={VERSION_DRAFT}>草稿</option>
          {versions.map((v) => (
            <option key={v.id} value={String(v.version)}>
              v{v.version}
            </option>
          ))}
        </select>
        <button type="button" onClick={newConversation} className="ml-auto rounded-md border px-3 py-1 text-sm">
          新对话
        </button>
      </div>

      <div className="min-h-64 space-y-3 rounded-lg border p-4" aria-label="对话区">
        {turns.length === 0 ? <p className="text-sm text-muted-foreground">发送消息开始对话。</p> : null}
        {turns.map((turn, i) =>
          turn.role === "user" ? (
            <p key={i} className="rounded-md bg-muted px-3 py-2 text-sm">
              {turn.text}
            </p>
          ) : (
            <div key={i} className="space-y-2">
              {turn.steps.map((step) => (
                <details key={step.seq} data-step-type={step.type} className="rounded-md border px-3 py-1 text-sm">
                  <summary>
                    步骤 {step.seq} · {step.type}
                  </summary>
                </details>
              ))}
              {turn.text ? <p className="px-1 text-sm">{turn.text}</p> : null}
            </div>
          ),
        )}
        {busy ? <p className="text-xs text-muted-foreground">运行中…</p> : null}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          aria-label="消息"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入消息…"
          className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
        />
        <button type="submit" disabled={busy || input.trim() === ""} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">
          发送
        </button>
      </form>
    </section>
  );
}
