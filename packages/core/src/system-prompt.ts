import { SKILL_ATTACHMENT_TOOL_NAME, type AgentSkillAttachmentMeta } from "./agent-config.ts";

/** 系统提示组装：基础提示 + 挂载 skill 正文；若某 skill 含附件，附带可按需读取的文件清单。 */
export function buildSystemPrompt(
  base: string,
  skills: ReadonlyArray<{ name: string; body: string; attachments?: ReadonlyArray<AgentSkillAttachmentMeta> }>,
): string {
  if (skills.length === 0) return base;
  const sections = skills.map((s) => {
    const header = `## ${s.name}\n\n${s.body}`;
    if (!s.attachments || s.attachments.length === 0) return header;
    const files = s.attachments.map((a) => `- ${a.filename}`).join("\n");
    return `${header}\n\n可用附件（可调用工具 \`${SKILL_ATTACHMENT_TOOL_NAME}\` 按需读取，\`skillName\` 为 \`${s.name}\`）：\n${files}`;
  });
  return `${base}\n\n# Skills\n\n${sections.join("\n\n")}`;
}
