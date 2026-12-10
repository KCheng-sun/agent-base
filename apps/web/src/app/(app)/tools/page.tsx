import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { listSources, listTools } from "@/lib/server/tools";
import { HttpToolForm } from "./http-tool-form";
import { McpSourceForm } from "./mcp-source-form";
import { SensitiveToggle } from "./sensitive-toggle";

export const metadata: Metadata = { title: "工具库 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function ToolsPage() {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user || user.role !== "admin") {
    return (
      <div className="grid gap-6">
        <PageHeader title="工具库" />
        <p className="text-muted-foreground">需要管理员权限。</p>
      </div>
    );
  }
  const [tools, sources] = await Promise.all([listTools(), listSources()]);
  return (
    <div className="grid gap-8">
      <PageHeader title="工具库" description="注册 MCP 源与 HTTP 工具；标记为敏感的工具调用需要审批" />
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">注册 MCP 源</h2>
        <McpSourceForm />
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">注册 HTTP 工具</h2>
        <HttpToolForm />
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">工具列表</h2>
        {tools.length === 0 ? <p className="text-sm text-muted-foreground">还没有工具。注册 MCP 源或 HTTP 工具后会出现在这里。</p> : null}
        <ul className="grid gap-3">
          {tools.map((t) => (
            <li key={t.id} className="grid gap-1 rounded-lg border p-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-lg font-semibold">{t.name}</h2>
                <SensitiveToggle toolId={t.id} sensitive={t.sensitive} />
              </div>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">类型</dt>
                <dd>
                  <code>{t.kind}</code>
                  {t.httpParamLocation ? <span className="text-muted-foreground">（参数放 {t.httpParamLocation}）</span> : null}
                </dd>
                <dt className="text-muted-foreground">描述</dt>
                <dd>{t.description}</dd>
                {t.sourceId ? (
                  <>
                    <dt className="text-muted-foreground">来自源工具</dt>
                    <dd>
                      <code>{t.sourceToolName}</code>
                    </dd>
                  </>
                ) : null}
                {t.httpUrl ? (
                  <>
                    <dt className="text-muted-foreground">URL</dt>
                    <dd>
                      <code>
                        {t.httpMethod} {t.httpUrl}
                      </code>
                    </dd>
                  </>
                ) : null}
              </dl>
            </li>
          ))}
        </ul>
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">MCP 源</h2>
        {sources.length === 0 ? <p className="text-sm text-muted-foreground">还没有 MCP 源。</p> : null}
        <ul className="grid gap-3">
          {sources.map((s) => (
            <li key={s.id} className="grid gap-1 rounded-lg border p-4">
              <h2 className="text-lg font-semibold">{s.name}</h2>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">类型</dt>
                <dd>
                  <code>{s.kind}</code>
                </dd>
                <dt className="text-muted-foreground">地址</dt>
                <dd>
                  <code>{s.url}</code>
                </dd>
                {Object.keys(s.headers).length > 0 ? (
                  <>
                    <dt className="text-muted-foreground">鉴权头</dt>
                    <dd>
                      {Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join("；")}
                    </dd>
                  </>
                ) : null}
              </dl>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
