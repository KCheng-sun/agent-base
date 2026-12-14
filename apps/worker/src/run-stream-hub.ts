import type { RunStore } from "@agent-base/core";

/** 实时推给订阅者的事件：思考 / 正文增量、worker 落库唤醒、运行结束。 */
export type RunHubEvent =
  | { type: "reasoning_delta" | "delta"; text: string; turn: number }
  | { type: "db_change" }
  | { type: "finished" };

type Listener = (event: RunHubEvent) => void;

interface LiveRun {
  /** 本进程正在执行；false = 等待审批暂停中（订阅者留着，恢复后继续收实时增量） */
  active: boolean;
  /** 当前段落的编号：每次模型调用开始（含同轮重试、审批后恢复）自增，从 1 计 */
  turn: number;
  /** 各轮累计的思考文本：跨轮保留，供后订阅者补发 */
  reasoning: Map<number, string>;
  /** 当前轮的正文：换轮或同轮重试即清空，只有最后一轮的正文是最终回答 */
  text: string;
  listeners: Set<Listener>;
}

/**
 * worker 进程内的运行实时事件总线：模型增量不落库，经这里广播给事件流订阅者
 * （每 token 写库、走 Redis 都已被否决，见变更 design D2）。
 * shortcut: 单进程内存态，运行结束即释放；多 worker 横向扩展时要换成跨进程通道。
 */
export class RunStreamHub {
  private readonly runs = new Map<string, LiveRun>();

  /** 订阅：运行进行中则立刻补发缓冲（累计思考 + 当前轮正文）；否则告知「先按库里的状态走」。返回取消函数。 */
  subscribe(runId: string, listener: Listener): () => void {
    const run = this.ensure(runId);
    run.listeners.add(listener);
    if (run.active) {
      for (const [turn, text] of run.reasoning) listener({ type: "reasoning_delta", text, turn });
      if (run.text) listener({ type: "delta", text: run.text, turn: run.turn });
    } else {
      listener({ type: "finished" });
    }
    return () => {
      run.listeners.delete(listener);
      this.releaseIfIdle(runId, run);
    };
  }

  listenerCount(runId: string): number {
    return this.runs.get(runId)?.listeners.size ?? 0;
  }

  /**
   * 每次模型调用开始。编号由 hub 自增而不是沿用模型循环的轮次：重试同一轮、审批后恢复（循环从第 1 轮重新开始）
   * 对订阅者来说都是新的一段，前端看到编号变化才会丢掉上一段的旁白从头累积（design D2）。
   */
  startTurn(runId: string): void {
    const run = this.ensure(runId);
    if (!run.active) run.reasoning.clear(); // 恢复运行：上一段的思考已落库在步骤里
    run.active = true;
    run.turn += 1;
    run.text = "";
  }

  pushReasoning(runId: string, text: string): void {
    const run = this.live(runId);
    if (!run) return;
    run.reasoning.set(run.turn, (run.reasoning.get(run.turn) ?? "") + text);
    this.broadcast(run, { type: "reasoning_delta", text, turn: run.turn });
  }

  pushText(runId: string, text: string): void {
    const run = this.live(runId);
    if (!run) return;
    run.text += text;
    this.broadcast(run, { type: "delta", text, turn: run.turn });
  }

  /** worker 自己写了库（步骤 / 状态）→ 唤醒订阅者立刻读库，不必等兜底轮询。 */
  notifyDbChange(runId: string): void {
    const run = this.live(runId);
    if (run) this.broadcast(run, { type: "db_change" });
  }

  /** 运行结束（终态，或等待审批而暂停）：通知订阅者、释放缓冲；订阅者在，条目就留着等恢复。 */
  finish(runId: string): void {
    const run = this.runs.get(runId);
    if (!run || !run.active) return;
    run.active = false;
    run.text = "";
    run.reasoning.clear();
    this.broadcast(run, { type: "finished" });
    this.releaseIfIdle(runId, run);
  }

  /** 给运行循环用的 store：步骤 / 状态落库成功后顺便唤醒订阅者。 */
  wrapStore(store: RunStore, runId: string): RunStore {
    const after = <T>(promise: Promise<T>) =>
      promise.then((value) => {
        this.notifyDbChange(runId);
        return value;
      });
    return {
      saveStep: (step) => after(store.saveStep(step)),
      setStatus: (status, opts) => after(store.setStatus(status, opts)),
      saveMessages: (messages) => store.saveMessages(messages),
      load: () => store.load(),
    };
  }

  private ensure(runId: string): LiveRun {
    let run = this.runs.get(runId);
    if (!run) {
      run = { active: false, turn: 0, reasoning: new Map(), text: "", listeners: new Set() };
      this.runs.set(runId, run);
    }
    return run;
  }

  private live(runId: string): LiveRun | undefined {
    const run = this.runs.get(runId);
    return run?.active ? run : undefined;
  }

  private releaseIfIdle(runId: string, run: LiveRun): void {
    if (!run.active && run.listeners.size === 0) this.runs.delete(runId);
  }

  private broadcast(run: LiveRun, event: RunHubEvent): void {
    for (const listener of run.listeners) listener(event);
  }
}

/** 进程内单例：runner 写、事件服务器读。 */
export const runStreamHub = new RunStreamHub();
