import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSessionUserByCookieHeader } from "@/lib/server/auth";
import { getAgent } from "@/lib/server/agents";
import { ChatPage } from "./chat-page";

export const metadata: Metadata = { title: "对话 · Agent Base" };

export const dynamic = "force-dynamic";

export default async function AgentChatPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ session?: string }> }) {
  const { id } = await params;
  if (!(await getSessionUserByCookieHeader((await cookies()).toString()))) redirect("/login");
  const agent = await getAgent(id);
  if (!agent) notFound();
  const session = (await searchParams).session;
  return <ChatPage agentId={id} agentName={agent.name} initialSessionId={typeof session === "string" && session ? session : null} />;
}
