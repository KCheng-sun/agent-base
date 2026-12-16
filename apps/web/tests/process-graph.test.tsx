import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildProcessTree, type StepRecord } from "@agent-base/core";
import {
  NodeSheetActions,
  NodeSheetBody,
  ProcessGraph,
  edgesOf,
  layoutEdges,
} from "@/components/process-graph";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined }),
}));

const step = (
  seq: number,
  type: StepRecord["type"],
  extra: Partial<StepRecord> = {},
): StepRecord =>
  ({
    seq,
    type,
    startedAt: new Date(0),
    durationMs: null,
    tokens: null,
    model: null,
    input: null,
    output: null,
    error: null,
    ...extra,
  }) as StepRecord;

/** 模型两次失败后第三次成功并调用工具；工具成功；再调一个子智能体（子运行 c1）；最后一步工具尚无结果。 */
const steps = [
  step(1, "model_call", { error: "429 限流" }),
  step(2, "model_call", { error: "429 限流" }),
  step(3, "model_call", {
    model: "chat",
    durationMs: 120,
    tokens: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    output: {
      content: "查时间",
      toolCalls: [
        { id: "t1", name: "get_time", args: { tz: "Asia/Shanghai" } },
      ],
    },
  }),
  step(4, "tool_call", {
    input: { name: "get_time", args: { tz: "Asia/Shanghai" }, callId: "t1" },
  }),
  step(5, "tool_result", {
    input: { name: "get_time", args: { tz: "Asia/Shanghai" }, callId: "t1" },
    output: "2026-12-16 10:00",
    durationMs: 8,
  }),
  step(6, "model_call", {
    model: "chat",
    durationMs: 100,
    tokens: { promptTokens: 20, completionTokens: 0, totalTokens: 20 },
    output: {
      content: "",
      toolCalls: [
        { id: "t2", name: "spawn_researcher", args: { task: "调研" } },
      ],
    },
  }),
  step(7, "tool_call", {
    input: { name: "spawn_researcher", args: { task: "调研" }, callId: "t2" },
  }),
  step(8, "tool_result", {
    input: {
      name: "spawn_researcher",
      args: { task: "调研" },
      callId: "t2",
      ref: { runId: "c1" },
    },
    output: "子运行已启动",
    durationMs: 5,
  }),
  step(9, "model_call", {
    model: "chat",
    durationMs: 90,
    tokens: { promptTokens: 30, completionTokens: 0, totalTokens: 30 },
    output: {
      content: "",
      toolCalls: [{ id: "t3", name: "notify", args: { message: "hi" } }],
    },
  }),
  step(10, "tool_call", {
    input: { name: "notify", args: { message: "hi" }, callId: "t3" },
  }),
];
const nodes = (runStatus: string) => buildProcessTree(steps, { runStatus });

describe("ProcessGraph", () => {
  it("默认流程图视图：节点卡片带状态与角标，子智能体有虚线容器框（折叠时给展开按钮与打开子运行）", () => {
    const html = renderToStaticMarkup(
      <ProcessGraph nodes={nodes("running")} runId="r1" runStatus="running" />,
    );
    expect(html).toContain('aria-pressed="true"');
    // 视图切换的选中项要看得出来：白底浮起（同 shadcn Tabs），未选项透明
    const switchBtn = (label: string) => html.match(new RegExp(`<button[^>]*>${label}</button>`))?.[0] ?? "";
    expect(switchBtn("流程图")).toContain('data-state="active"');
    expect(switchBtn("列表")).toContain('data-state="inactive"');
    expect(html).toContain("data-edge-layer");
    // 独立渲染区：自带缩放工具栏，初始 100%
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="流程图缩放"');
    for (const name of ["缩小", "放大", "重置"])
      expect(html).toContain(`aria-label="${name}"`);
    expect(html).toContain("100%");
    expect(html.match(/data-node-kind="model"/g)).toHaveLength(3);
    expect(html.match(/data-node-kind="tool"/g)).toHaveLength(3);
    expect(html).toContain('data-frame-key="c1-frame"');
    // 子智能体容器框默认展开（SSR 里先显示加载占位），按钮是「收起」
    expect(html).toContain("收起子流程");
    expect(html).not.toContain("展开子流程");
    expect(html).toContain("加载子运行步骤…");
    expect(html).toContain('href="/runs/c1"');
    expect(html).toContain("思考");
    expect(html).toContain("chat");
    expect(html).toContain("重试 2 次");
    expect(html).toContain("调用工具 get_time");
    expect(html).toContain("2026-12-16 10:00");
    expect(html).toContain("子智能体");
    // 最后一步工具还没有结果：进行中
    expect(html).toMatch(/调用工具 notify[\s\S]*进行中/);
    expect(html).toContain("完成");
    expect(html).toContain("120 ms · 15 tokens");
  });

  it("停在审批闸门时显示等待批准；运行已结束却没有结果按失败标注", () => {
    const waiting = renderToStaticMarkup(
      <ProcessGraph
        nodes={nodes("waiting_approval")}
        runStatus="waiting_approval"
      />,
    );
    expect(waiting).toMatch(/调用工具 notify[\s\S]*等待批准/);
    const failed = renderToStaticMarkup(
      <ProcessGraph
        nodes={nodes("failed")}
        runStatus="failed"
        failureReason="tool_timeout"
      />,
    );
    expect(failed).toMatch(/调用工具 notify[\s\S]*失败/);
    expect(failed).not.toContain("进行中");
  });

  it("列表视图是同一份数据的可展开文本列表", () => {
    const html = renderToStaticMarkup(
      <ProcessGraph nodes={nodes("succeeded")} defaultView="list" />,
    );
    expect(html.match(/data-node-kind="tool"/g)).toHaveLength(3);
    expect(html).toContain("<details");
    expect(html).toContain("重试 2 次");
    expect(html).not.toContain("data-edge-layer");
    expect(html).not.toContain('aria-label="流程图缩放"');
  });

  it("最后一轮思考与回答分开：回答单独是「最终回答」节点，连线标「给出回答」，不带重跑", () => {
    const finalNodes = buildProcessTree([
      step(1, "model_call", {
        model: "chat",
        durationMs: 10,
        output: {
          content: "现在 12:00。",
          reasoning: "查一下时间",
          toolCalls: [],
        },
      }),
      step(2, "final", { output: "现在 12:00。" }),
    ]);
    const html = renderToStaticMarkup(
      <ProcessGraph nodes={finalNodes} runId="r2" runStatus="succeeded" />,
    );
    expect(html).toContain('data-node-kind="final"');
    expect(html).toContain("最终回答");
    expect(html).toContain("现在 12:00。");
    expect(edgesOf(finalNodes, "r2").map((e) => e.label)).toEqual(["给出回答"]);
    const sheet = renderToStaticMarkup(<NodeSheetBody node={finalNodes[1]!} />);
    expect(sheet).toContain("现在 12:00。");
    expect(
      renderToStaticMarkup(
        <NodeSheetActions
          node={finalNodes[1]!}
          runId="r2"
          onError={() => {}}
        />,
      ),
    ).not.toContain("从此处重跑");
    expect(
      renderToStaticMarkup(
        <ProcessGraph
          nodes={finalNodes}
          runId="r2"
          runStatus="succeeded"
          defaultView="list"
        />,
      ),
    ).toContain("最终回答");
  });

  it("连线：主干相邻节点依次相连并标出调用 / 返回；子智能体去程从节点连到容器框，回程「返回结果」从容器框回到主干下一个节点", () => {
    const edges = edgesOf(nodes("running"));
    expect(
      edges.map((e) => [
        e.from,
        e.to,
        e.label,
        e.toFrame ?? false,
        e.fromFrame ?? false,
      ]),
    ).toEqual([
      ["model:1", "tool:4", "调用 get_time", false, false],
      ["tool:4", "model:6", "返回结果", false, false],
      ["model:6", "tool:7", "调用 spawn_researcher", false, false],
      ["tool:7", "c1-frame", "子运行", true, false],
      ["c1-frame", "model:9", "返回结果", false, true],
      ["model:9", "tool:10", "调用 notify", false, false],
    ]);
  });

  it("连线几何：主干从上一节点底边中点连到下一节点顶边中点；容器框在右侧时从节点右侧折线连到框标题，在下方时竖直相连", () => {
    const rects: Record<
      string,
      { x: number; y: number; w: number; h: number }
    > = {
      a: { x: 0, y: 0, w: 256, h: 60 },
      b: { x: 0, y: 160, w: 256, h: 40 },
      f: { x: 400, y: 200, w: 300, h: 120 },
    };
    const rectOf = (k: string) => rects[k];
    const trunk = layoutEdges(
      [{ from: "a", to: "b", label: "返回结果" }],
      rectOf,
    )[0]!;
    expect(trunk).toMatchObject({
      d: "M 128.5 60.5 L 128.5 160.5",
      label: { x: 128.5, y: 111.5 },
    });
    const side = layoutEdges(
      [{ from: "a", to: "f", toFrame: true, label: "子运行" }],
      rectOf,
    )[0]!;
    expect(side.d).toBe(
      "M 256.5 30.5 L 328.5 30.5 L 328.5 222.5 L 400.5 222.5",
    );
    expect(side.label).toEqual({ x: 328.5, y: 30.5 });
    const below = layoutEdges(
      [{ from: "b", to: "g", toFrame: true, label: "子运行" }],
      (k) => (k === "b" ? rects.b : { x: 0, y: 240, w: 256, h: 120 }),
    )[0]!;
    expect(below.d).toBe("M 128.5 200.5 L 128.5 240.5");
    expect(below.label).toEqual({ x: 128.5, y: 220 });
    // 回程：从容器框左下（标题对称位置）横着回到主干中线下行到下一节点顶边
    const back = layoutEdges(
      [{ from: "f", to: "g", fromFrame: true, label: "返回结果" }],
      (k) => (k === "f" ? rects.f : { x: 0, y: 400, w: 256, h: 40 }),
    )[0]!;
    expect(back.d).toBe("M 400.5 298.5 L 128.5 298.5 L 128.5 400.5");
    expect(back.label).toEqual({ x: 264.5, y: 298.5 });
  });

  it("抽屉正文：输入 / 输出 / token / 耗时 / 错误 / 失败尝试，并提供从此处重跑；子智能体节点另给打开子运行", () => {
    const [m, , , sub, , pend] = nodes("running");
    const model = m!;
    const subagent = sub!;
    const pending = pend!;
    const modelHtml = renderToStaticMarkup(<NodeSheetBody node={model} />);
    expect(modelHtml).toContain("失败尝试");
    expect(modelHtml).toContain("429 限流");
    expect(modelHtml).toContain("120 ms");
    expect(modelHtml).toContain("15 tokens");
    expect(modelHtml).toContain("get_time(");
    const modelActions = renderToStaticMarkup(
      <NodeSheetActions node={model} runId="r1" onError={() => {}} />,
    );
    expect(modelActions).toContain("从此处重跑");
    expect(modelActions).not.toContain("打开子运行");

    const subHtml = renderToStaticMarkup(<NodeSheetBody node={subagent} />);
    expect(subHtml).toContain("调研");
    expect(subHtml).toContain("子运行已启动");
    const subActions = renderToStaticMarkup(
      <NodeSheetActions node={subagent} runId="r1" onError={() => {}} />,
    );
    expect(subActions).toContain(`href="/runs/c1"`);
    expect(subActions).toContain("打开子运行");

    const pendingHtml = renderToStaticMarkup(<NodeSheetBody node={pending} />);
    expect(pendingHtml).toContain("尚无结果");
  });
});

it("对话过程面板：只给列表视图，且不提供「从此处重跑」（重跑统一在运行记录的详情页）", () => {
  const html = renderToStaticMarkup(
    <ProcessGraph nodes={nodes("succeeded")} runId="r1" runStatus="succeeded" views={["list"]} forkable={false} />,
  );
  expect(html).toContain('data-process-view="list"');
  expect(html).not.toContain('aria-label="视图"');
  expect(html).not.toContain("从此处重跑");
  // 运行详情页的列表视图照旧可以重跑
  expect(renderToStaticMarkup(<ProcessGraph nodes={nodes("succeeded")} runId="r1" views={["list"]} />)).toContain("从此处重跑");
});
