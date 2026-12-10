"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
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
import { Button } from "@/components/ui/button";

export function AgentDeleteDialog({ agentId, name }: { agentId: string; name: string }) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);

  // 弹窗在点击时即关闭，请求期间和失败后的反馈交给页面上的提示
  function onDelete() {
    setDeleting(true);
    fetch(`/api/agents/${agentId}`, { method: "DELETE" })
      .then((res) => {
        if (res.ok) {
          toast.success(`已删除「${name}」`);
          router.push("/agents");
        } else {
          toast.error("删除失败");
        }
      })
      .catch(() => toast.error("删除失败"))
      .finally(() => setDeleting(false));
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" disabled={deleting}>
          删除
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除智能体「{name}」？</AlertDialogTitle>
          <AlertDialogDescription>删除后不再出现在列表中，API key 立即失效，此操作无法撤销。</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDelete}>
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
