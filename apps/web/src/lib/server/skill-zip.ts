import { unzipSync, type Unzipped } from "fflate";

/** 导入限制：原始包、解压总量与文件数三道闸，防 zip bomb。 */
export const SKILL_ZIP_LIMITS = { rawBytes: 10 * 1024 * 1024, totalBytes: 10 * 1024 * 1024, files: 100 } as const;

export interface SkillZipEntry {
  filename: string;
  contentType: string;
  data: Buffer;
}

export interface ParsedSkillZip {
  name: string | null;
  body: string;
  attachments: SkillZipEntry[];
}

const IGNORED_SEGMENTS = new Set(["__MACOSX", ".DS_Store", "Thumbs.db"]);

const MIME_BY_EXT: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  json: "application/json",
  yaml: "application/yaml",
  yml: "application/yaml",
  xml: "application/xml",
  csv: "text/csv",
  js: "text/javascript",
  ts: "text/plain",
  py: "text/plain",
  sh: "text/plain",
  html: "text/html",
  css: "text/css",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
};

export function contentTypeFor(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** 轻量 frontmatter：只读顶层 `name:`，不引 YAML 依赖。 */
export function readFrontmatterName(markdown: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown.trimStart());
  if (!m) return null;
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^name\s*:\s*["']?([^"'\r\n#]+?)["']?\s*(#.*)?$/.exec(line);
    if (kv) return kv[1]!.trim();
  }
  return null;
}

const normalize = (p: string): string => p.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/, "");

/**
 * 解析技能压缩包：根目录（或唯一顶层目录下）的 SKILL.md 为正文，其余文件为附件。
 * 任一安全检查失败抛 Error（调用方转 400）。
 */
export function parseSkillZip(bytes: Uint8Array): ParsedSkillZip {
  if (bytes.byteLength > SKILL_ZIP_LIMITS.rawBytes) throw new Error(`压缩包超过 ${SKILL_ZIP_LIMITS.rawBytes >> 20} MB 上限`);
  let unzipped: Unzipped;
  try {
    unzipped = unzipSync(bytes);
  } catch (e) {
    throw new Error(`无法解压：${e instanceof Error ? e.message : String(e)}`);
  }
  if (Object.keys(unzipped).length > SKILL_ZIP_LIMITS.files) throw new Error(`文件数超过 ${SKILL_ZIP_LIMITS.files} 个上限`);

  const entries: Array<{ path: string; data: Uint8Array }> = [];
  let total = 0;
  for (const [rawName, data] of Object.entries(unzipped)) {
    if (/^[A-Za-z]:|^\//.test(rawName) || rawName.split(/[\\/]/).includes("..")) throw new Error(`非法路径：${rawName}`);
    const path = normalize(rawName);
    const segments = path.split("/");
    if (!path || segments.some((s) => !s || IGNORED_SEGMENTS.has(s))) continue;
    total += data.byteLength;
    if (total > SKILL_ZIP_LIMITS.totalBytes) throw new Error(`解压后总大小超过 ${SKILL_ZIP_LIMITS.totalBytes >> 20} MB 上限`);
    entries.push({ path, data });
  }

  // 唯一顶层目录且其下有 SKILL.md → 剥离该前缀
  const tops = new Set(entries.map((e) => e.path.split("/")[0]!));
  const singleTop = tops.size === 1 ? [...tops][0]! : null;
  if (singleTop && entries.some((e) => e.path === `${singleTop}/SKILL.md`)) {
    for (const e of entries) e.path = e.path.slice(singleTop.length + 1);
  }

  const skillMd = entries.find((e) => e.path.toLowerCase() === "skill.md");
  if (!skillMd) throw new Error("压缩包中缺少 SKILL.md");
  const body = Buffer.from(skillMd.data).toString("utf8");
  const attachments = entries
    .filter((e) => e !== skillMd)
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((e) => ({ filename: e.path, contentType: contentTypeFor(e.path), data: Buffer.from(e.data) }));
  return { name: readFrontmatterName(body), body, attachments };
}
