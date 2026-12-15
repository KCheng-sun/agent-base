"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { AlertRuleForm, type AlertRuleFormValues, type AlertRuleOption } from "./alert-rule-form";

export function AlertRuleDialog({
  agents,
  initial,
  ruleId,
}: {
  agents: AlertRuleOption[];
  initial?: Partial<AlertRuleFormValues>;
  ruleId?: string;
}) {
  const [open, setOpen] = useState(false);
  const editing = Boolean(initial && ruleId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={editing ? "outline" : "default"} size={editing ? "sm" : "default"}>
          {editing ? "编辑" : "新建告警规则"}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑告警规则" : "新建告警规则"}</DialogTitle>
          <DialogDescription>
            {editing ? "修改后立即生效，下一扫描周期按新规则评估。" : "按时间窗监控指标，越过阈值时通过 webhook 通知。"}
          </DialogDescription>
        </DialogHeader>
        <AlertRuleForm
          agents={agents}
          initial={initial}
          onSubmitUrl={editing ? `/api/alerts/${ruleId}` : "/api/alerts"}
          onSaved={() => setOpen(false)}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
