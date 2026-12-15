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
import {
  EvaluationCreateForm,
  type EvalAgentOption,
  type EvalDatasetOption,
  type EvalProviderOption,
} from "./evaluation-create-form";

export function EvaluationCreateDialog({
  agents,
  datasets,
  providers,
}: {
  agents: EvalAgentOption[];
  datasets: EvalDatasetOption[];
  providers: EvalProviderOption[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>新建评测</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>新建评测</DialogTitle>
          <DialogDescription>发起离线批量评测，或为智能体开启在线生产运行抽样评审。</DialogDescription>
        </DialogHeader>
        <EvaluationCreateForm
          agents={agents}
          datasets={datasets}
          providers={providers}
          onCreated={() => setOpen(false)}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
