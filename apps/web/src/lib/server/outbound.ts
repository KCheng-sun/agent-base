import dns from "node:dns/promises";
import { isIP } from "node:net";
import { checkOutboundHost, checkOutboundUrl, type OutboundCheck } from "@agent-base/core";

export type Lookup = (host: string) => Promise<string[]>;

const defaultLookup: Lookup = async (host) => (await dns.lookup(host, { all: true })).map((r) => r.address);

/**
 * 保存模型供应商 / MCP 源 / HTTP 工具 / 告警 webhook 地址前的 SSRF 校验：
 * core 的协议与主机名黑名单 → 放行名单（OUTBOUND_ALLOW_PRIVATE_HOSTS，逗号分隔）→ DNS 解析后逐 IP 检查。
 * 只在保存时校验；挡不住保存后的 DNS 重绑定（设计文档已列为残余风险）。
 */
export async function assertOutboundUrl(url: string, deps: { lookup?: Lookup } = {}): Promise<OutboundCheck> {
  const allowHosts = (process.env.OUTBOUND_ALLOW_PRIVATE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const pre = checkOutboundHost(url, allowHosts);
  if (!pre.ok) return pre;
  if (isIP(pre.host) || allowHosts.includes(pre.host)) return checkOutboundUrl(url, { resolved: [], allowHosts });
  let resolved: string[];
  try {
    resolved = await (deps.lookup ?? defaultLookup)(pre.host);
  } catch {
    resolved = [];
  }
  return checkOutboundUrl(url, { resolved, allowHosts });
}

/** 服务函数里用：不通过则抛出，路由映射为 400。 */
export class OutboundUrlError extends Error {}

export async function assertOutboundUrlOrThrow(url: string): Promise<void> {
  const check = await assertOutboundUrl(url);
  if (!check.ok) throw new OutboundUrlError(check.error);
}

/** 路由里用：不通过 → 400（表单按 `fields[].path` 就地显示）；通过 → null。 */
export async function outboundRejection(url: string, path: string): Promise<Response | null> {
  const check = await assertOutboundUrl(url);
  return check.ok ? null : Response.json({ error: check.error, fields: [{ path, message: check.error }] }, { status: 400 });
}
