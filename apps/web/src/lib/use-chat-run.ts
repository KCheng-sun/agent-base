"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyRunDetail,
  applyRunEvent,
  decideApproval,
  isTerminalStatus,
  newAssistant,
  runsToMessages,
  triggersRefresh,
  type AssistantState,
  type ChatMessage,
  type ChatRun,
  type ChatRunDetail,
} from "./chat-model";
import { readRunEvents } from "./run-events";

// 流在非终态断开时的自动重连次数
const MAX_RECONNECTS = 3;

function writeSessionToUrl(sessionId: string | null): void {
  const url = new URL(window.location.href);
  if (sessionId) url.searchParams.set("session", sessionId);
  else url.searchParams.delete("session");
  window.history.replaceState(null, "", url);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function errorOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** 聊天页的全部客户端逻辑：发送、读事件流、拉详情、审批、恢复会话。状态归集在纯函数（chat-model.ts）。 */
export function useChatRun(agentId: string, initialSessionId: string | null) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const sessionIdRef = useRef<string | null>(initialSessionId);
  // 「新对话」或组件卸载后 +1，让还在飞的回调全部作废
  const generation = useRef(0);
  // 每条运行的详情请求按次序编号，只应用最新一次的结果（避免乱序覆盖）
  const fetchSeq = useRef(new Map<string, number>());

  const patch = useCallback((runId: string, fn: (m: AssistantState) => AssistantState) => {
    setMessages((prev) => prev.map((m) => (m.role === "assistant" && m.runId === runId ? { ...m, ...fn(m) } : m)));
  }, []);

  const fetchDetail = useCallback(
    async (runId: string, gen: number): Promise<ChatRunDetail | null> => {
      const seq = (fetchSeq.current.get(runId) ?? 0) + 1;
      fetchSeq.current.set(runId, seq);
      const res = await fetch(`/api/runs/${runId}`);
      if (!res.ok) return null;
      const detail = (await res.json()) as ChatRunDetail;
      if (gen !== generation.current || seq !== fetchSeq.current.get(runId)) return null;
      patch(runId, (m) => applyRunDetail(m, detail));
      return detail;
    },
    [patch],
  );

  const watch = useCallback(
    async (runId: string, gen: number, attempt = 0): Promise<void> => {
      let detail: ChatRunDetail | null = null;
      try {
        const res = await fetch(`/v1/runs/${runId}/events`, { headers: { accept: "text/event-stream" } });
        if (!res.ok || !res.body) throw new Error(`事件流失败（HTTP ${res.status}）`);
        await readRunEvents(res, (event, data) => {
          if (gen !== generation.current) return;
          patch(runId, (m) => applyRunEvent(m, { event, data }).state);
          if (triggersRefresh({ event, data })) void fetchDetail(runId, gen);
        });
        // 流结束：失败原因等以详情为准
        detail = await fetchDetail(runId, gen);
      } catch {
        // 网络或解析错误：下面按是否终态决定重连
      }
      if (gen !== generation.current) return;
      if (detail && isTerminalStatus(detail.run.status)) return;
      if (attempt >= MAX_RECONNECTS) {
        patch(runId, (m) => ({ ...m, error: "连接中断，请刷新页面重试" }));
        return;
      }
      await sleep(1000 * (attempt + 1));
      if (gen !== generation.current) return;
      await watch(runId, gen, attempt + 1);
    },
    [fetchDetail, patch],
  );

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message) return;
      const gen = generation.current;
      let sessionId = sessionIdRef.current;
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        sessionIdRef.current = sessionId;
        writeSessionToUrl(sessionId);
      }
      const tempId = crypto.randomUUID();
      setMessages((prev) => [...prev, { role: "user", text: message }, { role: "assistant", ...newAssistant(tempId) }]);
      try {
        const res = await fetch(`/api/agents/${agentId}/chat/runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message, sessionId }),
        });
        if (res.status !== 201) throw new Error(await errorOf(res));
        const { runId } = (await res.json()) as { runId: string };
        if (gen !== generation.current) return;
        setMessages((prev) => prev.map((m) => (m.role === "assistant" && m.runId === tempId ? { ...m, runId } : m)));
        void watch(runId, gen);
      } catch (e) {
        if (gen !== generation.current) return;
        patch(tempId, () => ({ ...newAssistant(tempId), phase: "failed", error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [agentId, patch, watch],
  );

  const decide = useCallback(
    async (runId: string, action: "approved" | "rejected") => {
      const gen = generation.current;
      patch(runId, (m) => decideApproval(m, action));
      const res = await fetch(`/api/runs/${runId}/${action === "approved" ? "approve" : "reject"}`, { method: "POST" });
      if (!res.ok) {
        const reason = await errorOf(res);
        patch(runId, (m) => ({ ...m, decision: null, error: `操作失败（${reason}）` }));
      } else {
        // 拒绝接口返回即运行已终态（rejectRun 同步写 failed / approval_rejected）：不等详情往返就放开输入
        if (action === "rejected") patch(runId, (m) => ({ ...m, phase: "failed", failureReason: "approval_rejected" }));
        await fetchDetail(runId, gen);
      }
    },
    [fetchDetail, patch],
  );

  const newConversation = useCallback(() => {
    generation.current += 1;
    sessionIdRef.current = null;
    writeSessionToUrl(null);
    setMessages([]);
  }, []);

  // 进入页面：带 ?session 时还原对话，未结束的运行重新开流
  useEffect(() => {
    const gen = ++generation.current;
    const sessionId = sessionIdRef.current;
    if (!sessionId) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/runs?agentId=${agentId}&sessionId=${sessionId}&mode=chat`);
      if (!res.ok) return;
      const { runs } = (await res.json()) as { runs: ChatRun[] };
      if (cancelled || gen !== generation.current) return;
      setMessages(runsToMessages(runs));
      for (const run of runs) {
        const detail = await fetchDetail(run.id, gen);
        if (cancelled || gen !== generation.current || !detail) continue;
        if (!isTerminalStatus(detail.run.status)) void watch(run.id, gen);
      }
    })();
    return () => {
      cancelled = true;
      generation.current += 1;
    };
    // 只在进入时还原一次；之后的会话切换都由 send / newConversation 自己管理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  const busy = messages.some((m) => m.role === "assistant" && !isTerminalStatus(m.phase === "done" ? "succeeded" : m.phase));

  return { messages, busy, send, decide, newConversation };
}
