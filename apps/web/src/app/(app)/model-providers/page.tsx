import type { Metadata } from "next";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { PageHeader } from "@/components/page-header";
import { listProviders } from "@/lib/server/model-providers";
import { ProviderForm } from "./provider-form";
import { cookies } from "next/headers";

export const metadata: Metadata = { title: "模型供应商 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function ModelProvidersPage() {
  const user = await getSessionUserByCookieHeader((await cookies()).toString());
  if (!user || user.role !== "admin") {
    return (
      <div className="grid gap-6">
        <PageHeader title="模型供应商" />
        <p className="text-muted-foreground">需要管理员权限。</p>
      </div>
    );
  }
  const providers = await listProviders();
  return (
    <div className="grid gap-8">
      <PageHeader title="模型供应商" description="模型供应商及其可用模型；保存前可测试连接" />
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">新建供应商</h2>
        <ProviderForm />
      </section>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">已有供应商</h2>
        {providers.length === 0 ? <p className="text-sm text-muted-foreground">还没有供应商。配置后才能创建智能体。</p> : null}
        <ul className="grid gap-3">
          {providers.map((p) => (
            <li key={p.id} className="grid gap-1 rounded-lg border p-4">
              <h2 className="text-lg font-semibold">{p.name}</h2>
              <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">类型</dt>
                <dd>
                  <code>{p.type}</code>
                </dd>
                <dt className="text-muted-foreground">Base URL</dt>
                <dd>
                  <code>{p.baseUrl}</code>
                </dd>
                <dt className="text-muted-foreground">API Key</dt>
                <dd>
                  <code>{p.apiKey}</code>
                </dd>
                <dt className="text-muted-foreground">模型</dt>
                <dd>{p.models.map((m) => `${m.id}（${m.contextWindow}）`).join("、")}</dd>
              </dl>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
