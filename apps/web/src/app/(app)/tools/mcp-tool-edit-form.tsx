"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** MCP 工具的定义来自源服务器，平台侧只能改说明与敏感标记。 */
export function McpToolEditForm({
  toolId,
  name,
  description: initialDescription,
  sensitive: initialSensitive,
  onSaved,
  onCancel,
}: {
  toolId: string;
  name: string;
  description: string;
  sensitive: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [description, setDescription] = useState(initialDescription);
  const [sensitive, setSensitive] = useState(initialSensitive);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        const res = await fetch(`/api/tools/${toolId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ description, sensitive }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(body.error ?? "保存失败");
          return;
        }
        toast.success(`已保存「${name}」`);
        router.refresh();
        onSaved();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6" onSubmit={onSubmit}>
      <div className="grid gap-2">
        <Label htmlFor={`mcp-desc-${toolId}`}>描述</Label>
        <Textarea id={`mcp-desc-${toolId}`} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={sensitive} onCheckedChange={(v) => setSensitive(v === true)} />
        敏感（调用前需人工批准）
      </label>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={busy}>
          保存
        </Button>
      </div>
    </form>
  );
}
