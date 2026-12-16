"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Maximize2, PanelLeft, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { runModeLabel } from "@/lib/ui/labels";
import type { ChatTarget } from "@/lib/chat-model";
import { useChatRun, type ChatSession } from "@/lib/use-chat-run";
import { ChatMessageView } from "./chat-message";
import { SessionSummaryBanner } from "@/components/session-summary-banner";

const TARGET_PRODUCTION = "production";
const TARGET_DRAFT = "draft";

/** 历史会话栏里的一项：点击切换；删除要确认（运行记录保留）。 */
function SessionItem({
  session,
  active,
  onOpen,
  onDelete,
}: {
  session: ChatSession;
  active: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-1 rounded">
      <Button
        variant="ghost"
        size="sm"
        data-session-id={session.id}
        className={`h-auto w-full min-w-0 flex-col items-start justify-start gap-0 px-2 py-1 text-left font-normal ${active ? "bg-accent" : ""}`}
        aria-current={active ? "true" : undefined}
        onClick={onOpen}
      >
        <span data-session-title className="w-full truncate">
          {session.title}
        </span>
        <span className="flex w-full items-center gap-1 text-xs text-muted-foreground">
          <Badge variant="secondary">{runModeLabel(session.mode)}</Badge>
          <span className="truncate">
            {new Date(session.updatedAt).toLocaleString("zh-CN")}
          </span>
        </span>
      </Button>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={`删除会话 ${session.title}`}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除会话？</AlertDialogTitle>
            <AlertDialogDescription>
              「{session.title}
              」会从历史会话中移除，不能恢复；其中的运行记录仍可在「运行记录」里查看。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete}>删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

/**
 * 统一的对话工作区：弹窗与全屏页共用。左侧历史会话栏，右侧顶栏（目标选择 / 新对话 / 入口相关链接）、消息区、输入框。
 * variant=dialog 时顶栏给「全屏打开 / 关闭」，variant=page 时给返回详情页的链接。
 */
export function ChatWorkspace({
  agentId,
  agentName,
  initialSessionId,
  variant,
  onSessionChange,
  onClose,
}: {
  agentId: string;
  agentName: string;
  initialSessionId: string | null;
  variant: "dialog" | "page";
  onSessionChange?: (sessionId: string | null) => void;
  /** 弹窗用：顶栏的关闭按钮 */
  onClose?: () => void;
}) {
  const {
    messages,
    busy,
    restoring,
    sessionId,
    sessionSummary,
    sessions,
    target,
    productionVersion,
    versions,
    ready,
    send,
    decide,
    openSession,
    newConversation,
    removeSession,
    setTarget,
  } = useChatRun({ agentId, initialSessionId, onSessionChange });
  const [draft, setDraft] = useState("");
  const [showSessions, setShowSessions] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLElement>(null);
  // 只有视图贴着底部才跟着新内容滚动：用户上滑回看时不把他拉回来；自己发消息 / 切换会话时重新贴底
  const stick = useRef(true);
  // 用户主动贴底（发消息 / 切会话）后的第一次渲染不看滚动位置：切换后的内容还没排版，位置不可信
  const pinned = useRef(false);
  // 贴底与否以当前滚动位置为准，而不是等 scroll 事件：事件派发可能晚于这次渲染，上滑后紧跟着到达的内容会把人拉回底部
  const syncStick = useCallback(() => {
    const el = scrollerRef.current;
    if (el)
      stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);
  const scrollToBottom = () => {
    stick.current = true;
    pinned.current = true;
    endRef.current?.scrollIntoView({ block: "end" });
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    el.addEventListener("scroll", syncStick);
    return () => el.removeEventListener("scroll", syncStick);
  }, [syncStick]);

  useEffect(() => {
    // 还在还原会话时列表可能被清空，等还原完的那次渲染再消费「贴底」
    if (pinned.current && !restoring) pinned.current = false;
    else if (!pinned.current) syncStick();
    if (stick.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, syncStick, restoring]);

  const submit = () => {
    if (busy || !ready || !draft.trim()) return;
    scrollToBottom();
    void send(draft);
    setDraft("");
  };

  const debug = target !== "production";
  const fullscreenHref = `/agents/${agentId}/chat${sessionId ? `?session=${sessionId}` : ""}`;

  return (
    <div className="flex h-full min-h-0">
      <aside
        aria-label="历史会话"
        className={`${showSessions ? "flex" : "hidden"} w-56 shrink-0 flex-col border-r sm:flex`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-3">
          <h2 className="text-sm font-medium">历史会话</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            className="sm:hidden"
            aria-label="收起历史会话"
            onClick={() => setShowSessions(false)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        <ul className="grid gap-1 overflow-y-auto p-2">
          {sessions.map((s) => (
            <SessionItem
              key={s.id}
              session={s}
              active={s.id === sessionId}
              onOpen={() => {
                scrollToBottom();
                openSession(s.id);
              }}
              onDelete={() =>
                // 调用括号不能少：只写 async 函数不调用等于什么都没做
                void (async () => {
                  if (!(await removeSession(s.id))) toast.error("删除会话失败");
                })()
              }
            />
          ))}
        </ul>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-2 sm:px-3">
          <Button
            variant="ghost"
            size="icon"
            className="sm:hidden"
            aria-label="历史会话"
            aria-expanded={showSessions}
            onClick={() => setShowSessions((v) => !v)}
          >
            <PanelLeft aria-hidden="true" />
          </Button>
          {variant === "page" ? (
            // 全屏页的一级标题：axe 的 page-has-heading-one（弹窗里由 DialogTitle 充当）
            <h1 className="min-w-0 text-sm font-medium">
              <Link
                href={`/agents/${agentId}`}
                className="flex items-center gap-1 hover:underline"
              >
                <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{agentName}</span>
              </Link>
            </h1>
          ) : (
            <h2 className="truncate text-sm font-medium">{agentName}</h2>
          )}
          {debug ? (
            <Badge variant="info">{runModeLabel("playground")}</Badge>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Label htmlFor="chat-target" className="text-muted-foreground">
              目标
            </Label>
            <Select
              value={String(target)}
              disabled={busy}
              onValueChange={(v) =>
                setTarget(
                  v === TARGET_DRAFT
                    ? "draft"
                    : v === TARGET_PRODUCTION
                      ? "production"
                      : Number(v),
                )
              }
            >
              <SelectTrigger id="chat-target" className="w-40 sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem
                  value={TARGET_PRODUCTION}
                  disabled={!productionVersion}
                >
                  生产版本{" "}
                  {productionVersion ? `v${productionVersion}` : "（未发布）"}
                </SelectItem>
                <SelectItem value={TARGET_DRAFT}>草稿</SelectItem>
                {versions?.map((v) => (
                  <SelectItem key={v.id} value={String(v.version)}>
                    历史版本 v{v.version}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={newConversation}
            >
              新对话
            </Button>
            {variant === "dialog" ? (
              <Button asChild variant="ghost" size="icon-sm">
                <Link href={fullscreenHref} aria-label="全屏打开">
                  <Maximize2 aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
            {variant === "dialog" ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="关闭对话"
                onClick={onClose}
              >
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </header>
        <main
          ref={scrollerRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-6"
        >
          <div className="mx-auto grid w-full max-w-3xl gap-4">
            {sessionSummary ? (
              <SessionSummaryBanner
                summary={sessionSummary.summary}
                summarizedRounds={sessionSummary.summarizedRounds}
              />
            ) : null}
            {messages.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">
                {restoring
                  ? "加载对话…"
                  : debug
                    ? `正在调试「${agentName}」的${targetLabel(target)}，不会计入正式指标。`
                    : `开始和「${agentName}」对话。`}
              </p>
            ) : null}
            {messages.map((message, i) => (
              <ChatMessageView key={i} message={message} onDecide={decide} />
            ))}
            <div ref={endRef} />
          </div>
        </main>
        <footer className="shrink-0 border-t">
          <form
            className="mx-auto flex w-full max-w-3xl items-end gap-2 px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Textarea
              aria-label="输入消息"
              placeholder={busy ? "等待回答…" : ready ? "输入消息…" : "加载中…"}
              rows={1}
              className="max-h-40 min-h-10 overflow-y-auto"
              value={draft}
              disabled={busy || !ready}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <Button type="submit" disabled={busy || !ready || !draft.trim()}>
              发送
            </Button>
          </form>
        </footer>
      </div>
    </div>
  );
}

function targetLabel(target: ChatTarget): string {
  return target === "draft" ? "草稿" : `历史版本 v${target}`;
}
