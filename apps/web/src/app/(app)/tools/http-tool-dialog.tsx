"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { HttpToolForm } from "./http-tool-form";

export function HttpToolDialog() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>注册 HTTP 工具</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>注册 HTTP 工具</DialogTitle>
          <DialogDescription>填一个 HTTP 接口，智能体即可把它当作工具调用。</DialogDescription>
        </DialogHeader>
        <HttpToolForm onRegistered={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
