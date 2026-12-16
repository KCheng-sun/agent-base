import { buildProcessTree, type ProcessNode } from "@agent-base/core";
import type { TreeStepInput } from "@/components/process-tree";
import { isTerminalStatus } from "@/lib/chat-model";
import { readRunEvents } from "@/lib/run-events";

const MAX_RECONNECTS = 3;

export interface FlowState {
  nodes: ProcessNode[];
  status: string;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * 跟随一条运行的流程：先拉详情，未结束就订阅 /v1/runs/{id}/events，每条 step / status 事件重取详情
 * （以详情为准：含失败原因与归并后的节点），到终态或取消为止。返回取消函数。
 */
export function followRun(opts: {
  runId: string;
  onFlow: (flow: FlowState) => void;
  onError?: (message: string) => void;
  /** 已知的运行状态（调用方手里已有详情时传）：有值就不再先拉详情；终态则不订阅 */
  initialStatus?: string | null;
  fetch?: Fetch;
  /** 重连退避基数（毫秒）：第 n 次重连等 n 倍；测试传 0 */
  reconnectDelayMs?: number;
}): () => void {
  const {
    runId,
    onFlow,
    onError,
    initialStatus,
    fetch: fetchImpl = fetch,
    reconnectDelayMs = 1000,
  } = opts;
  const controller = new AbortController();
  let attempt = 0;
  let currentStatus = initialStatus ?? "running";
  // 事件可能连发：同一时刻只保留一次详情请求，连发期间再来就排队一次，避免乱序的旧响应覆盖新结果
  let inFlight = false;
  let again = false;
  /** 拉一次详情；返回是否拿到了有效详情。 */
  const refresh = async (): Promise<boolean> => {
    if (inFlight) {
      again = true;
      return false;
    }
    inFlight = true;
    let ok = false;
    try {
      const res = await fetchImpl(`/api/runs/${runId}`, {
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => ({}))) as {
        run?: { status: string; failureReason: string | null };
        steps?: TreeStepInput[];
        error?: string;
      };
      // 读 body 时被 abort 掐断会落到空对象：这不是「零步骤」，别写进状态
      if (!res.ok || !body.run) throw new Error(body.error ?? "加载失败");
      currentStatus = body.run.status;
      onFlow({
        nodes: buildProcessTree(body.steps ?? [], {
          runStatus: currentStatus,
          failureReason: body.run.failureReason,
        }),
        status: currentStatus,
      });
      ok = true;
      if (isTerminalStatus(currentStatus)) controller.abort();
    } catch (e) {
      if (!controller.signal.aborted)
        onError?.(e instanceof Error ? e.message : "加载失败");
    } finally {
      inFlight = false;
      if (again && !controller.signal.aborted) {
        again = false;
        void refresh();
      }
      return ok;
    }
  };
  const connect = async (): Promise<void> => {
    // 没有初始数据就先拉详情；连详情都拉不到（如运行不存在）就不用订阅了
    if (!initialStatus && !(await refresh())) return;
    if (controller.signal.aborted || isTerminalStatus(currentStatus)) return;
    try {
      const res = await fetchImpl(`/v1/runs/${runId}/events`, {
        headers: { accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await readRunEvents(res, (event) => {
        if (event === "step" || event === "status") void refresh();
      });
    } catch {
      // 断流或网络错误：重取一次详情，仍非终态再重连
    }
    if (controller.signal.aborted) return;
    await refresh();
    if (
      controller.signal.aborted ||
      isTerminalStatus(currentStatus) ||
      attempt >= MAX_RECONNECTS
    )
      return;
    attempt += 1;
    setTimeout(() => void connect(), reconnectDelayMs * attempt);
  };
  void connect();
  return () => controller.abort();
}
