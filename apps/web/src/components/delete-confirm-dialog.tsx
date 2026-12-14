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
import { mutate } from "@/lib/ui/mutate";

/**
 * 删除二次确认：确认后弹窗立即关闭，结果走 toast（409 占用名单由 mutate 拼入），成功后刷新列表。
 * 引用校验以服务端为准（唯一真相源，避免前端预检与实际删除之间的竞态）。
 */
export function DeleteConfirmDialog({
  name,
  title,
  description,
  endpoint,
  successMessage,
  onDeleted,
}: {
  name: string;
  title: string;
  description: string;
  endpoint: string;
  successMessage?: string;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={busy}>
          删除
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              setBusy(true);
              void mutate(endpoint, { method: "DELETE" }, `删除「${name}」失败`).then((ok) => {
                if (ok) {
                  toast.success(successMessage ?? `已删除「${name}」`);
                  if (onDeleted) onDeleted();
                  else router.refresh();
                }
                setBusy(false);
              });
            }}
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
