"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { AgentCreateForm, type Provider } from "./agent-create-form";

export function AgentCreateDialog({ providers }: { providers: Provider[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => ref.current?.close();
  return (
    <>
      <Button onClick={() => ref.current?.showModal()}>新建智能体</Button>
      <dialog
        ref={ref}
        aria-labelledby="agent-create-title"
        className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-xl bg-background p-0 text-foreground shadow-lg"
      >
        <div className="grid gap-4 p-6">
          <h2 id="agent-create-title" className="text-lg font-medium">
            新建智能体草稿
          </h2>
          <AgentCreateForm providers={providers} onCreated={close} onCancel={close} />
        </div>
      </dialog>
    </>
  );
}
