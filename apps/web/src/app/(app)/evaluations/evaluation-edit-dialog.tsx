"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Pencil } from "lucide-react";
import { EvaluationEditForm, type EditableEvaluation } from "./evaluation-edit-form";
import type { EvalProviderOption } from "./evaluation-create-form";

export function EvaluationEditDialog({ evaluation, providers }: { evaluation: EditableEvaluation; providers: EvalProviderOption[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`编辑评测 ${evaluation.name}`}>
          <Pencil className="size-3" aria-hidden="true" />
          编辑
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>编辑评测</DialogTitle>
          <DialogDescription>{evaluation.kind === "online" ? "在线抽样评审：改动对之后的抽样打分生效。" : "评分标准与评审模型以发起时为准。"}</DialogDescription>
        </DialogHeader>
        <EvaluationEditForm evaluation={evaluation} providers={providers} onSaved={() => setOpen(false)} onCancel={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
