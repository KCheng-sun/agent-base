import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getAgent, listVersions } from "@/lib/server/agents";
import { ChatConsole } from "./chat-console";

export const metadata: Metadata = { title: "使用智能体 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ session?: string }> }) {
  const { id } = await params;
  if (!(await getSessionUserByCookieHeader((await cookies()).toString()))) redirect("/login");
  const agent = await getAgent(id);
  if (!agent) notFound();
  // 聊天只针对已发布的智能体
  const production = (await listVersions(id)).find((v) => v.isProduction);
  if (!production) redirect(`/agents/${id}`);
  const session = (await searchParams).session;
  return (
    <ChatConsole agentId={id} agentName={agent.name} productionVersion={production.version} initialSessionId={typeof session === "string" && session ? session : null} />
  );
}
