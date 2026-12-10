"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ProviderForm } from "./provider-form";

export function ProviderDialog() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>新建供应商</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>新建供应商</DialogTitle>
          <DialogDescription>填入接口地址与密钥；保存前可以先测试连接。</DialogDescription>
        </DialogHeader>
        <ProviderForm onSaved={close} onCancel={close} />
      </DialogContent>
    </Dialog>
  );
}
