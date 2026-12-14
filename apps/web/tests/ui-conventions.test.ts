import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// 与 apps/web/docs/ui-patterns.md §6「颜色与文案」对应：页面代码只用语义令牌和 shadcn 控件。
type Rule = "palette" | "inline-color" | "native-control";

const RULES: Record<Rule, RegExp> = {
  palette: /\b(?:bg|text|border|ring|from|via|to|fill|stroke|outline|shadow|divide|placeholder|caret|accent|decoration)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?\b/,
  "inline-color": /(["'`])#[0-9a-fA-F]{3,8}\1|\b(?:rgba?|hsla?|oklch)\(|\[(?:#|color:#)[0-9a-fA-F]{3,8}\]/,
  // 小写标签即原生控件；shadcn 组件（Button / Input / Textarea / Select）首字母大写，不会命中
  "native-control": /<(?:select|option|textarea|button|input)\b/,
};

export function detect(source: string): Array<{ line: number; rule: Rule; text: string }> {
  const found: Array<{ line: number; rule: Rule; text: string }> = [];
  source.split("\n").forEach((text, i) => {
    for (const rule of Object.keys(RULES) as Rule[]) {
      if (RULES[rule].test(text)) found.push({ line: i + 1, rule, text: text.trim() });
    }
  });
  return found;
}

const SRC = join(process.cwd(), "src");
const SCAN_DIRS = ["app", "components"];
// shadcn 自带组件是上游代码（约定不改）：遮罩用的 bg-black/… 和组件内部的原生元素都属于实现细节，这两条规则豁免
// 自定义上传按钮里 sr-only 的 <input type="file"> 同属实现细节（页面代码仍不写原生控件）
const EXEMPT: Partial<Record<Rule, string[]>> = {
  palette: ["components/ui"],
  "native-control": ["components/ui", "components/file-upload-button.tsx"],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => (e.isFile() && /\.tsx?$/.test(e.name)) || undefined)
    .map((e) => join(e.parentPath, e.name))
    .map((p) => relative(SRC, p).replaceAll("\\", "/"));
}

describe("界面源码约定（ui-patterns.md §6）", () => {
  it("检测器：识别裸调色板类、内联颜色、原生控件", () => {
    expect(detect('<p className="text-red-600" />').map((v) => v.rule)).toEqual(["palette"]);
    expect(detect('<div className="bg-blue-500/50 border-amber-300" />').map((v) => v.rule)).toEqual(["palette"]);
    expect(detect('<p style={{ color: "#fff" }} />').map((v) => v.rule)).toEqual(["inline-color"]);
    expect(detect("const overlay = 'rgba(0,0,0,.4)';").map((v) => v.rule)).toEqual(["inline-color"]);
    expect(detect('<input type="checkbox" />').map((v) => v.rule)).toEqual(["native-control"]);
    expect(detect('<select value="x"><option value="x" />').map((v) => v.rule)).toEqual(["native-control"]);
    expect(detect('<button type="submit">发送</button>').map((v) => v.rule)).toEqual(["native-control"]);
    expect(detect('<textarea rows={6} />').map((v) => v.rule)).toEqual(["native-control"]);
    expect(detect('<input type="file" />').map((v) => v.rule)).toEqual(["native-control"]);
    expect(detect('<div className="bg-[#fff]" />').map((v) => v.rule)).toEqual(["inline-color"]);
    expect(detect('<div className="bg-[color:#fff]" />').map((v) => v.rule)).toEqual(["inline-color"]);
    expect(detect("const tint = 'hsl(0 0% 50%)';").map((v) => v.rule)).toEqual(["inline-color"]);
    expect(detect("const tint = 'oklch(0.7 0.1 200)';").map((v) => v.rule)).toEqual(["inline-color"]);
  });

  it("检测器：不误伤语义令牌、变体前缀、shadcn 组件和普通井号", () => {
    expect(detect('className="bg-primary text-destructive placeholder:text-muted-foreground border-warning"')).toEqual([]);
    expect(detect('placeholder="# 退款政策\\n\\n7 天内可退" href="/agents#top"')).toEqual([]);
    expect(detect('<Button type="submit" /> <Textarea rows={6} /> <Input type="file" />')).toEqual([]);
    expect(detect('type Props = React.ComponentProps<"button">')).toEqual([]);
  });

  it("src/app 与 src/components 无违例", () => {
    const violations = SCAN_DIRS.flatMap((dir) =>
      sourceFiles(join(SRC, dir)).flatMap((file) =>
        detect(readFileSync(join(SRC, file), "utf8"))
          .filter((v) => !EXEMPT[v.rule]?.some((prefix) => file.startsWith(prefix)))
          .map((v) => `${file}:${v.line}  ${v.rule}  ${v.text}`),
      ),
    );
    expect(violations).toEqual([]);
  });
  it("交互规则文档 ui-patterns.md 在位且八个小节齐全", () => {
    const doc = readFileSync(join(process.cwd(), "docs/ui-patterns.md"), "utf8");
    for (const section of ["容器", "反馈", "加载、空数据、状态", "列表与表单", "页面骨架", "颜色与文案", "新增页面的顺序", "场景索引"]) {
      expect(doc).toMatch(new RegExp("^## [0-9]+\\. " + section, "m"));
    }
  });
});
