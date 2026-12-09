/** 系统提示组装：基础提示 + 挂载 skill 正文（第一版全部常驻注入，design D5/skills spec）。 */
export function buildSystemPrompt(base: string, skills: ReadonlyArray<{ name: string; body: string }>): string {
  if (skills.length === 0) return base;
  const sections = skills.map((s) => `## ${s.name}\n\n${s.body}`).join("\n\n");
  return `${base}\n\n# Skills\n\n${sections}`;
}
