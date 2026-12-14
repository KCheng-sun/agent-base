"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { FileUploadButton } from "@/components/file-upload-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function SkillImportForm({ onImported, onCancel }: { onImported: () => void; onCancel: () => void }) {
  const router = useRouter();
  const uid = useId();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onImport() {
    if (!file) return;
    setError(null);
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    if (name.trim()) fd.set("name", name.trim());
    void (async () => {
      try {
        const res = await fetch("/api/skills/import", { method: "POST", body: fd });
        const body = (await res.json().catch(() => ({}))) as { skill?: { name: string }; error?: string };
        if (!res.ok || !body.skill) {
          setError(body.error ?? "导入失败");
          return;
        }
        toast.success(`已导入「${body.skill.name}」`);
        router.refresh();
        onImported();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onImport();
      }}
    >
      <div className="grid gap-2">
        <span className="text-sm font-medium">压缩包</span>
        <FileUploadButton label="选择 .zip 文件" accept=".zip,application/zip" disabled={busy} onFiles={(files) => setFile(files[0] ?? null)} />
        <p className="text-sm text-muted-foreground">
          {file ? (
            <>
              已选择：<span className="font-medium text-foreground">{file.name}</span>
            </>
          ) : (
            "包根目录（或唯一顶层目录下）需包含 SKILL.md，作为正文；其余文件作为附件导入。"
          )}
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`import-name-${uid}`}>名称</Label>
        <Input id={`import-name-${uid}`} value={name} onChange={(e) => setName(e.target.value)} placeholder="留空则取 SKILL.md 的 name，其次取文件名" />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={busy || !file}>
          导入
        </Button>
      </div>
    </form>
  );
}
