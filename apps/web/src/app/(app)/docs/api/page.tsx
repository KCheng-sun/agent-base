import type { Metadata } from "next";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { Streamdown } from "streamdown";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "API 接入文档 · Agent Base" };

/** 接入文档页：唯一来源是仓库里的 docs/api.md，这里只负责渲染。 */
export default async function ApiDocsPage() {
  const markdown = await readFile(path.join(process.cwd(), "docs/api.md"), "utf8");
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title="API 接入文档" description="用智能体的 API key 从外部系统发起运行、取回结果" />
      <article className="chat-markdown max-w-3xl rounded-lg border bg-card p-6 text-sm">
        {/* 标题由 PageHeader 出；Markdown 里的 H1 只给仓库直接阅读用 */}
        <Streamdown mode="static">{markdown.replace(/^# .*\n/, "")}</Streamdown>
      </article>
    </div>
  );
}
