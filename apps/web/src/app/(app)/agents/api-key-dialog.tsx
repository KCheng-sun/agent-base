"use client";

import { Copy, Eye, EyeOff, KeyRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type View = { hasApiKey: boolean; viewable: boolean; apiKey: string | null };

/**
 * 智能体卡片的「API key」：打开时查已签发的 key（默认掩码，只露末 4 位），可切换明文、复制、二次确认后重置。
 * 关闭即卸载，重开回到掩码。viewable=false（迁移前只存哈希 / 密文解不开）时就地说明，只能重置。
 */
export function ApiKeyDialog({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [view, setView] = useState<View | null>(null);
  // 查询失败时不能落到「尚未签发」：那会给出一个能把线上 key 顶掉的「签发」按钮
  const [loadFailed, setLoadFailed] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<null | "issue" | "reset">(null);
  const key = view?.viewable ? view.apiKey : null;

  async function load() {
    setView(null);
    setShow(false);
    setLoadFailed(false);
    const res = await fetch(`/api/agents/${agentId}/api-key`);
    if (!res.ok) return setLoadFailed(true);
    setView((await res.json()) as View);
  }

  async function issue(reset: boolean) {
    setBusy(reset ? "reset" : "issue");
    try {
      const res = await fetch(`/api/agents/${agentId}/api-key`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { apiKey?: string; error?: string };
      if (res.ok && body.apiKey) {
        // 刚签发 / 重置的 key 直接显示明文：这是用户最需要抄走它的时刻
        setView({ hasApiKey: true, viewable: true, apiKey: body.apiKey });
        setShow(true);
        toast.success(reset ? "已重置 API key" : "已签发 API key");
      } else toast.error(body.error ?? (reset ? "重置失败" : "签发失败"));
    } catch {
      toast.error(reset ? "重置失败" : "签发失败");
    } finally {
      setBusy(null);
    }
  }

  async function copyText(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      // 内网 http 访问不是安全上下文，浏览器不提供剪贴板接口
      toast.error("复制失败，请手动选中后复制");
    }
  }
  const copy = () => copyText(key!, "已复制 API key");
  // 域名是占位：部署地址各不相同，让调用方自己换
  const curl = [
    `curl -X POST https://example.com/v1/agents/${agentId}/runs \\`,
    `  -H "Authorization: Bearer <API_KEY>" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"message": "你好"}'`,
  ].join("\n");

  return (
    <Dialog onOpenChange={(open) => open && void load()}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          API key
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogTitle>「{agentName}」的 API key</DialogTitle>
        <DialogDescription>外部调用默认打到生产版本；发布新版本不改变 key。</DialogDescription>
        <div className="grid gap-3">
          {!view && !loadFailed ? <p className="text-sm text-muted-foreground">加载中…</p> : null}
          {loadFailed ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-destructive">加载失败，暂时无法确认是否已签发。</p>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                重试
              </Button>
            </div>
          ) : null}
          {view && !view.hasApiKey ? <p className="text-sm text-muted-foreground">还没有 API key。签发后即可用 key 调用生产版本。</p> : null}
          {view?.hasApiKey && !view.viewable ? <p className="text-sm text-warning">这个 key 是早期签发的，库内只存了哈希，无法查看原文；重置后即可查看。</p> : null}
          {key ? (
            <div className="flex flex-wrap items-center gap-2">
              <code data-api-key className="rounded bg-muted px-2 py-1 font-mono text-sm break-all">
                {show ? key : `••••${key.slice(-4)}`}
              </code>
              <Button variant="ghost" size="icon-sm" aria-label={show ? "隐藏 API key" : "显示 API key"} onClick={() => setShow(!show)}>
                {show ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                复制
              </Button>
            </div>
          ) : null}
          {view ? (
            <section className="grid gap-2 rounded-lg border p-3" aria-label="如何调用">
              <h3 className="text-sm font-medium">如何调用</h3>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                <li>
                  把示例里的 <code className="font-mono">&lt;API_KEY&gt;</code> 换成这个 key，域名换成你的部署地址。
                </li>
                <li>
                  用返回的 <code className="font-mono">run_id</code> 轮询 <code className="font-mono">GET /v1/runs/&#123;run_id&#125;</code>，或订阅 SSE 事件流拿增量。
                </li>
              </ol>
              <pre className="overflow-x-auto rounded bg-muted p-3 font-mono text-xs whitespace-pre">
                <code>{curl}</code>
              </pre>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" size="sm" onClick={() => void copyText(curl, "已复制 curl 示例")}>
                  <Copy aria-hidden="true" />
                  复制 curl 示例
                </Button>
                <Link href="/docs/api" className="text-sm underline underline-offset-3">
                  完整接入文档
                </Link>
              </div>
            </section>
          ) : null}
          {view && !view.hasApiKey ? (
            <div>
              <Button disabled={busy !== null} onClick={() => void issue(false)}>
                <KeyRound aria-hidden="true" />
                签发 API key
              </Button>
            </div>
          ) : null}
          {view?.hasApiKey ? (
            <div>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" size="sm" disabled={busy !== null}>
                    重置 API key
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>重置 API key？</AlertDialogTitle>
                    <AlertDialogDescription>旧 key 立即失效，正在使用它的外部调用会马上被拒绝；新 key 随即显示在这里。</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction onClick={() => void issue(true)}>重置</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
