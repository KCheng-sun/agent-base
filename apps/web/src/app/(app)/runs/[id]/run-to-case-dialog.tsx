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
import { RunToCaseForm } from "./run-to-case-form";

export function RunToCaseDialog({
  runId,
  runInput,
  datasets,
}: {
  runId: string;
  runInput: string;
  datasets: Array<{ id: string; name: string }>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={datasets.length === 0}>
          转为用例
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>转为用例</DialogTitle>
          <DialogDescription>将本次运行的输入加入指定用例集，供后续回归评测。</DialogDescription>
        </DialogHeader>
        <RunToCaseForm
          runId={runId}
          runInput={runInput}
          datasets={datasets}
          onSaved={() => setOpen(false)}
          onCancel={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
