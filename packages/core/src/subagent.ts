import type { ToolDefinition } from "./model-client";

/** 子智能体嵌套深度上限（含根运行在内第 5 层之后不得再调用子智能体） */
export const MAX_SUBAGENT_DEPTH = 5;

/** 把名称转成工具名可用的 ascii slug；含非 ascii 字符时返回空串，由调用方回退到 agentId */
export function slugify(name: string): string {
  if (/[^\x20-\x7E]/.test(name)) return "";
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug;
}

export function subagentToolName(name: string, agentId: string): string {
  return `run_subagent_${slugify(name) || `agent-${agentId}`}`;
}

export interface SubagentToolInput {
  agentId: string;
  name: string;
  description: string | null;
}

/** 内置子智能体工具：单 `input` 入参，永不 sensitive（敏感工具的审批落在子运行内部） */
export function buildSubagentToolDef(sub: SubagentToolInput): ToolDefinition & { sensitive: boolean } {
  const desc = `调用子智能体「${sub.name}」处理子任务并返回其最终输出。${sub.description ? ` ${sub.description}` : ""}`.trim();
  return {
    name: subagentToolName(sub.name, sub.agentId),
    description: desc,
    inputSchema: {
      type: "object",
      properties: { input: { type: "string", description: "要交给子智能体的任务描述" } },
      required: ["input"],
    },
    sensitive: false,
  };
}

/**
 * 在子智能体关系图上做 DFS 找环；有环返回环上节点序列（起点在首尾重复），无环返回 null。
 * graph: 父智能体 id → 其子智能体 id 列表
 */
export function detectSubagentCycle(graph: Record<string, string[]>): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  for (const k of Object.keys(graph)) color.set(k, WHITE);

  function dfs(node: string, path: string[]): string[] | null {
    color.set(node, GRAY);
    path.push(node);
    for (const next of graph[node] ?? []) {
      const c = color.get(next) ?? WHITE;
      if (c === GRAY) {
        // 找到环：截取从 next 开始到当前节点
        const idx = path.indexOf(next);
        return path.slice(idx);
      }
      if (c === WHITE) {
        const found = dfs(next, path);
        if (found) return found;
      }
    }
    path.pop();
    color.set(node, BLACK);
    return null;
  }

  for (const node of Object.keys(graph)) {
    if ((color.get(node) ?? WHITE) === WHITE) {
      const found = dfs(node, []);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 校验一组子智能体的工具名是否冲突；有冲突返回含冲突名称的错误文案，否则 null。
 * 非 ascii 名称回退到 agent-<id>，因此需要 agentIds 才能准确判断。
 */
export function validateSubagentSlugs(names: string[], agentIds?: string[]): string | null {
  const toolNames = names.map((n, i) => subagentToolName(n, agentIds?.[i] ?? String(i)));
  const byName = new Map<string, string[]>();
  names.forEach((n, i) => {
    const key = toolNames[i]!;
    byName.set(key, [...(byName.get(key) ?? []), n]);
  });
  for (const [, group] of byName) {
    if (group.length > 1) {
      return `子智能体名称冲突：${[...new Set(group)].join("、")} 会生成相同的工具名，请重命名`;
    }
  }
  return null;
}
