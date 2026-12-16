/**
 * 出站地址校验（SSRF 防护）：平台对外发起请求的四类地址（模型供应商、MCP 源、HTTP 工具、告警 webhook）
 * 在保存前统一过这一道。只在保存时校验；运行时不重复校验。
 */
export type OutboundCheck = { ok: true; host: string } | { ok: false; error: string };

export const SSRF_ERROR = "地址不允许指向内网 / 本机（SSRF 防护）；如确需访问，请把主机名加入 OUTBOUND_ALLOW_PRIVATE_HOSTS";

const BLOCKED_HOSTS = new Set(["localhost"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal"];

/** 协议与格式；主机名黑名单与 IP 范围在 checkOutboundUrl 里（放行名单之后）。 */
export function parseOutboundUrl(url: string): OutboundCheck {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: "地址格式不正确" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "地址只支持 http / https" };
  }
  // 去掉 IPv6 方括号与尾点（`localhost.` 是同一个主机，否则绕过黑名单去解析）
  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host) return { ok: false, error: "地址缺少主机名" };
  return { ok: true, host };
}

function isPrivateV4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 || // 0.0.0.0/8 未指定
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a === 127 ||
    (a === 169 && b === 254) // 链路本地，含云元数据 169.254.169.254
  );
}

/** 把 IPv6 文本展开成 8 个 16 位分组；不是 IPv6 返回 null。 */
function parseIpv6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const embeddedV4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (embeddedV4) {
    const v4 = embeddedV4[2]!.split(".").map(Number);
    s = `${embeddedV4[1]}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 ? (halves[1] ? halves[1].split(":") : []) : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail].map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g))) return null;
  return groups;
}

function isPrivateV6(ip: string): boolean {
  const g = parseIpv6(ip);
  if (!g) return false;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 链路本地
  // ::ffff:a.b.c.d（IPv4 映射地址）按 IPv4 规则判
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return isPrivateV4(`${g[6]! >> 8}.${g[6]! & 0xff}.${g[7]! >> 8}.${g[7]! & 0xff}`);
  }
  return false;
}

/** 不依赖 node:net（core 会进浏览器 chunk）：IPv4 点分四段，含冒号即按 IPv6 处理 */
function ipFamily(ip: string): 4 | 6 | 0 {
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return 4;
  return ip.includes(":") ? 6 : 0;
}

/** 私网 / 回环 / 链路本地 / 云元数据 / 未指定地址，IPv4 与 IPv6（含 IPv4 映射）。非 IP 返回 false。 */
export function isPrivateAddress(ip: string): boolean {
  const kind = ipFamily(ip);
  if (kind === 4) return isPrivateV4(ip);
  if (kind === 6) return isPrivateV6(ip);
  return false;
}

/**
 * 不解析的那一层：协议与格式 → 放行名单（按主机名，跳过黑名单与 IP 范围）→ 主机名黑名单。
 * 发请求 / 解析之前先过这一层。
 */
export function checkOutboundHost(url: string, allowHosts?: string[]): OutboundCheck {
  const parsed = parseOutboundUrl(url);
  if (!parsed.ok) return parsed;
  const { host } = parsed;
  if (allowHosts?.some((h) => h.trim().toLowerCase() === host)) return parsed;
  if (BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, error: SSRF_ERROR };
  }
  return parsed;
}

/** 全量判定：checkOutboundHost → IP 字面量直接检查，域名检查解析出的每个 IP。 */
export function checkOutboundUrl(url: string, opts: { resolved: string[]; allowHosts?: string[] }): OutboundCheck {
  const pre = checkOutboundHost(url, opts.allowHosts);
  if (!pre.ok) return pre;
  const { host } = pre;
  if (opts.allowHosts?.some((h) => h.trim().toLowerCase() === host)) return pre;
  if (ipFamily(host) !== 0) return isPrivateAddress(host) ? { ok: false, error: SSRF_ERROR } : pre;
  if (opts.resolved.length === 0) return { ok: false, error: `无法解析主机名 ${host}` };
  if (opts.resolved.some(isPrivateAddress)) return { ok: false, error: SSRF_ERROR };
  return pre;
}
