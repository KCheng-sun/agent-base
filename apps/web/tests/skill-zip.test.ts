import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { contentTypeFor, parseSkillZip, readFrontmatterName, SKILL_ZIP_LIMITS } from "../src/lib/server/skill-zip";

const md = (s: string) => strToU8(s);
const zipped = (files: Record<string, Uint8Array>) => zipSync(files);

describe("skill-zip", () => {
  it("仓库真实样例：读 frontmatter name、保留相对路径、内容类型推断", () => {
    const parsed = parseSkillZip(new Uint8Array(readFileSync(new URL("../../../examples/skills/bilingual-copy-humanizer-1.0.0.zip", import.meta.url))));
    expect(parsed.name).toBe("bilingual-copy-humanizer");
    expect(parsed.attachments.map((a) => a.filename)).toContain("references/banned-words.md");
    expect(parsed.attachments.find((a) => a.filename === "agents/openai.yaml")!.contentType).toBe("application/yaml");
    expect(parsed.attachments.every((a) => a.data.byteLength > 0)).toBe(true);
  });

  it("唯一顶层目录自动剥离；__MACOSX / .DS_Store 噪音过滤", () => {
    const parsed = parseSkillZip(
      zipped({
        "my-skill/SKILL.md": md("---\nname: my-skill\n---\n# hi"),
        "my-skill/references/a.md": md("A"),
        "__MACOSX/my-skill/SKILL.md": md("junk"),
        "my-skill/.DS_Store": md("junk"),
      }),
    );
    expect(parsed.body).toContain("# hi");
    expect(parsed.attachments.map((a) => a.filename)).toEqual(["references/a.md"]);
  });

  it("frontmatter 缺失时 name 为 null；支持引号与行尾注释", () => {
    expect(readFrontmatterName("# 无 frontmatter")).toBeNull();
    expect(readFrontmatterName("---\nname: \"quoted name\" # 备注\n---\nbody")).toBe("quoted name");
    expect(readFrontmatterName("---\r\ndescription: x\r\nname: crlf\r\n---")).toBe("crlf");
  });

  it("安全：路径穿越、绝对路径、缺少 SKILL.md、文件数超限均抛可读错误", () => {
    expect(() => parseSkillZip(zipped({ "SKILL.md": md("x"), "../evil.txt": md("x") }))).toThrow(/非法路径/);
    expect(() => parseSkillZip(zipped({ "SKILL.md": md("x"), "/abs/evil.txt": md("x") }))).toThrow(/非法路径/);
    expect(() => parseSkillZip(zipped({ "README.md": md("x") }))).toThrow(/缺少 SKILL.md/);
    const many: Record<string, Uint8Array> = { "SKILL.md": md("x") };
    for (let i = 0; i < SKILL_ZIP_LIMITS.files; i++) many[`f${i}.txt`] = md("x");
    expect(() => parseSkillZip(zipped(many))).toThrow(/文件数/);
    expect(() => parseSkillZip(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/无法解压/);
  });

  it("contentTypeFor 覆盖常见文本与二进制类型", () => {
    expect(contentTypeFor("a.md")).toBe("text/markdown");
    expect(contentTypeFor("a.bin")).toBe("application/octet-stream");
    expect(contentTypeFor("a.png")).toBe("image/png");
  });
});
