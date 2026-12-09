import { listAgents } from "@/lib/server/agents";
import { PlaygroundConsole } from "./playground-console";

export const dynamic = "force-dynamic";

export default async function PlaygroundPage() {
  const agents = await listAgents();
  return (
    <main className="mx-auto max-w-3xl px-6 py-8">
      <h1 className="text-2xl font-semibold">Playground</h1>
      <p className="mt-1 text-sm text-muted-foreground">选择智能体的草稿或已发布版本对话调试；同一对话保持会话历史。</p>
      <PlaygroundConsole agents={agents.map((a) => ({ id: a.id, name: a.name }))} />
    </main>
  );
}
