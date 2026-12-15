"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyRunDetail,
  applyRunEvent,
  decideApproval,
  isTerminalStatus,
  newAssistant,
  resetLive,
  runsToMessages,
  triggersRefresh,
  type AssistantState,
  type ChatMessage,
  type ChatRun,
  type ChatRunDetail,
  type ChatTarget,
} from "./chat-model";
import { readRunEvents } from "./run-events";

// 流在非终态断开时的自动重连次数
const MAX_RECONNECTS = 3;

/** 会话列表项（GET /api/sessions）。 */
export interface ChatSession {
  id: string;
  title: string;
  mode: string;
  updatedAt: string;
}

interface VersionOption {
  id: string;
  version: number;
  isProduction: boolean;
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

/** 对话的全部客户端逻辑：发送、读事件流、拉详情、审批、会话切换与列表、对话目标。状态归集在纯函数（chat-model.ts）。 */
export function useChatRun({
  agentId,
  initialSessionId,
  onSessionChange,
}: {
  agentId: string;
  initialSessionId: string | null;
  /** 会话变了（新建 / 切换 / 清空）时通知调用方；全屏页用它写网址，弹窗不关心 */
  onSessionChange?: (sessionId: string | null) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionSummary, setSessionSummary] = useState<{ summary: string; summarizedRounds: number } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  // 正在还原历史会话：还原完成的整表替换会盖掉这期间发的消息，所以此时不能发
  const [restoring, setRestoring] = useState(false);
  // null = 还在加载；加载完之前不能发消息，否则默认目标会落到草稿
  const [versions, setVersions] = useState<VersionOption[] | null>(null);
  // null = 还没选过，按是否有生产版本取默认
  const [pickedTarget, setPickedTarget] = useState<ChatTarget | null>(null);
  const sessionIdRef = useRef(sessionId);
  // 「新对话」或组件卸载后 +1，让还在飞的回调全部作废
  const generation = useRef(0);
  // 每条运行的详情请求按次序编号，只应用最新一次的结果（避免乱序覆盖）
  const fetchSeq = useRef(new Map<string, number>());

  const productionVersion = versions?.find((v) => v.isProduction)?.version ?? null;
  const target: ChatTarget = pickedTarget ?? (productionVersion ? "production" : "draft");

  const patch = useCallback((runId: string, fn: (m: AssistantState) => AssistantState) => {
    setMessages((prev) => prev.map((m) => (m.role === "assistant" && m.runId === runId ? { ...m, ...fn(m) } : m)));
  }, []);

  const selectSession = useCallback(
    (id: string | null) => {
      sessionIdRef.current = id;
      setSessionId(id);
      onSessionChange?.(id);
    },
    [onSessionChange],
  );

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
      // 新连接会从头补发缓冲：先清掉上次收到的半截，免得重复
      if (gen === generation.current) patch(runId, resetLive);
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

  const loadSessions = useCallback(async () => {
    const res = await fetch(`/api/sessions?agentId=${agentId}`);
    if (res.ok) setSessions(((await res.json()) as { sessions: ChatSession[] }).sessions);
  }, [agentId]);

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || !versions) return;
      const gen = generation.current;
      const isNewSession = !sessionIdRef.current;
      if (isNewSession) selectSession(crypto.randomUUID());
      const sessionId = sessionIdRef.current;
      const tempId = crypto.randomUUID();
      setMessages((prev) => [...prev, { role: "user", text: message }, { role: "assistant", ...newAssistant(tempId) }]);
      try {
        const res = await fetch(`/api/agents/${agentId}/chat/runs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message, sessionId, target }),
        });
        if (res.status !== 201) throw new Error(await errorOf(res));
        const { runId } = (await res.json()) as { runId: string };
        if (gen !== generation.current) return;
        setMessages((prev) => prev.map((m) => (m.role === "assistant" && m.runId === tempId ? { ...m, runId } : m)));
        if (isNewSession) void loadSessions();
        void watch(runId, gen);
      } catch (e) {
        if (gen !== generation.current) return;
        patch(tempId, () => ({ ...newAssistant(tempId), phase: "failed", error: e instanceof Error ? e.message : String(e) }));
      }
    },
    [agentId, loadSessions, patch, selectSession, target, versions, watch],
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

  /** 还原一个会话：历史运行 → 消息，没结束的运行重新开流。 */
  const restore = useCallback(
    async (id: string, gen: number) => {
      setRestoring(true);
      try {
        const res = await fetch(`/api/runs?agentId=${agentId}&sessionId=${id}`);
        if (!res.ok) return;
        const { runs, summary, summarizedRounds } = (await res.json()) as { runs: ChatRun[]; summary: string | null; summarizedRounds: number };
        if (gen !== generation.current) return;
        setMessages(runsToMessages(runs));
        setSessionSummary(summary ? { summary, summarizedRounds } : null);
        for (const run of runs) {
          const detail = await fetchDetail(run.id, gen);
          if (gen !== generation.current || !detail) continue;
          if (!isTerminalStatus(detail.run.status)) void watch(run.id, gen);
        }
      } finally {
        // 被新的会话切换 / 新对话顶替时由对方接管这个状态
        if (gen === generation.current) setRestoring(false);
      }
    },
    [agentId, fetchDetail, watch],
  );

  const openSession = useCallback(
    (id: string) => {
      const gen = ++generation.current;
      selectSession(id);
      setMessages([]);
      void restore(id, gen);
    },
    [restore, selectSession],
  );

  const newConversation = useCallback(() => {
    generation.current += 1;
    selectSession(null);
    setMessages([]);
    setSessionSummary(null);
    setRestoring(false);
  }, [selectSession]);

  /** 删除会话（软删除，运行记录保留）；删的是当前会话就回到空白的 新对话。返回是否成功。 */
  const removeSession = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/sessions/${id}`, { method: "DELETE" });
      if (!res.ok) return false;
      if (sessionIdRef.current === id) newConversation();
      await loadSessions();
      return true;
    },
    [loadSessions, newConversation],
  );

  // 进入时：拉版本与目标默认值；带 ?session 时还原对话
  useEffect(() => {
    const gen = ++generation.current;
    void (async () => {
      const res = await fetch(`/api/agents/${agentId}/versions`);
      if (gen === generation.current) setVersions(res.ok ? ((await res.json()) as { versions: VersionOption[] }).versions : []);
    })();
    void loadSessions();
    if (sessionIdRef.current) void restore(sessionIdRef.current, gen);
    return () => {
      generation.current += 1;
    };
    // 只在进入时还原一次；之后的会话切换都由 send / openSession / newConversation 自己管理
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  const busy = messages.some((m) => m.role === "assistant" && !isTerminalStatus(m.phase === "done" ? "succeeded" : m.phase));

  return {
    messages,
    busy,
    restoring,
    sessionId,
    sessionSummary,
    sessions,
    target,
    productionVersion,
    versions,
    ready: versions !== null && !restoring,
    send,
    decide,
    openSession,
    newConversation,
    removeSession,
    setTarget: setPickedTarget,
  };
}
