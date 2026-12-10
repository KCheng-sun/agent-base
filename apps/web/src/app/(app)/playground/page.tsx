import { listAgents } from "@/lib/server/agents";
import { PlaygroundConsole } from "./playground-console";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";

export default async function PlaygroundPage() {
  const agents = await listAgents();
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <PageHeader title="Playground" description="选择智能体的草稿或已发布版本对话调试；同一对话保持会话历史。" />
      <PlaygroundConsole agents={agents.map((a) => ({ id: a.id, name: a.name }))} />
    </div>
  );
}
