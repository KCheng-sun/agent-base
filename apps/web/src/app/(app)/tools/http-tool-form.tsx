"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Plus, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { paramLocationLabel } from "@/lib/ui/labels";
import type { ToolView } from "@/lib/server/tools";

const SCHEMA_PLACEHOLDER = '{"type":"object","properties":{"order_id":{"type":"string"}},"required":["order_id"]}';
const PARAM_LOCATIONS = ["query", "body"] as const;

/** existing：编辑态里已保存的加密请求头，键名只读、值留空表示保留原密文。 */
type HeaderRow = { key: string; value: string; existing?: boolean; masked?: string };
export type ProviderOption = { id: string; name: string; models: Array<{ id: string }> };

type ParsedTool = {
  name: string;
  description: string;
  method: string;
  url: string;
  paramLocation: "query" | "body";
  headers: Record<string, string>;
  inputSchema: Record<string, unknown>;
};

export function HttpToolForm({
  tool,
  providers,
  onDone,
  onCancel,
}: {
  tool?: ToolView;
  providers: ProviderOption[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const uid = useId();
  const editing = Boolean(tool);
  const [name, setName] = useState(tool?.name ?? "");
  const [description, setDescription] = useState(tool?.description ?? "");
  const [method, setMethod] = useState(tool?.httpMethod ?? "GET");
  const [url, setUrl] = useState(tool?.httpUrl ?? "");
  const [paramLocation, setParamLocation] = useState<(typeof PARAM_LOCATIONS)[number]>(
    tool?.httpParamLocation === "body" ? "body" : "query",
  );
  const [schemaText, setSchemaText] = useState(tool ? JSON.stringify(tool.inputSchema, null, 2) : "");
  const [rows, setRows] = useState<HeaderRow[]>(() =>
    tool ? Object.entries(tool.httpHeaders).map(([key, masked]) => ({ key, value: "", existing: true, masked })) : [],
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // AI 解析（可选）：只回填表单，不落库
  const [source, setSource] = useState("");
  const [modelValue, setModelValue] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const modelOptions = providers.flatMap((p) => p.models.map((m) => ({ value: `${p.id}/${m.id}`, label: `${p.name} / ${m.id}`, providerId: p.id, model: m.id })));
  const picked = modelOptions.find((o) => o.value === modelValue);

  function updateRow(i: number, patch: Partial<HeaderRow>) {
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }
  function removeRow(i: number) {
    const row = rows[i];
    if (row?.existing) setRemoved((prev) => [...prev, row.key]);
    setRows((prev) => prev.filter((_, j) => j !== i));
  }

  function onParse() {
    if (!picked) return;
    setParseError(null);
    setParsing(true);
    void (async () => {
      try {
        const res = await fetch("/api/tools/parse-http", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ providerId: picked.providerId, model: picked.model, source }),
        });
        const body = (await res.json().catch(() => ({}))) as { tool?: ParsedTool; error?: string };
        if (!res.ok || !body.tool) {
          setParseError(body.error ?? "解析失败");
          return;
        }
        const t = body.tool;
        setName(t.name);
        setDescription(t.description);
        setMethod(t.method);
        setUrl(t.url);
        setParamLocation(t.paramLocation);
        setSchemaText(JSON.stringify(t.inputSchema, null, 2));
        setRows(Object.entries(t.headers).map(([key, value]) => ({ key, value })));
        // 编辑态：解析结果里没出现的既有请求头视为移除
        setRemoved(editing ? Object.keys(tool!.httpHeaders).filter((k) => !(k in t.headers)) : []);
        toast.success("已回填，请核对后保存");
      } finally {
        setParsing(false);
      }
    })();
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    let inputSchema: unknown;
    try {
      inputSchema = schemaText.trim() ? JSON.parse(schemaText) : {};
    } catch {
      setError("输入 Schema 不是合法 JSON");
      return;
    }
    setError(null);
    setBusy(true);
    const setHeaders = Object.fromEntries(rows.filter((r) => r.key.trim() && r.value.trim()).map((r) => [r.key.trim(), r.value]));
    const headersPatch = Object.keys(setHeaders).length || removed.length ? { ...(Object.keys(setHeaders).length ? { set: setHeaders } : {}), ...(removed.length ? { remove: removed } : {}) } : undefined;
    void (async () => {
      try {
        const res = await fetch(editing ? `/api/tools/${tool!.id}` : "/api/tools", {
          method: editing ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            description,
            method,
            url,
            paramLocation,
            inputSchema,
            ...(editing ? { headersPatch } : { headers: setHeaders }),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          // 表单内失败就地显示并保留输入
          setError(body.error ?? (editing ? "保存失败" : "注册失败"));
          return;
        }
        toast.success(editing ? `已保存「${name}」` : `已注册「${name}」`);
        router.refresh();
        onDone();
      } finally {
        setBusy(false);
      }
    })();
  }

  return (
    <form className="grid gap-6" onSubmit={onSubmit}>
      <fieldset className="grid gap-2 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">AI 解析（可选）</legend>
        <Label htmlFor={`parse-source-${uid}`}>命令或接口文档</Label>
        <Textarea
          id={`parse-source-${uid}`}
          rows={3}
          spellCheck={false}
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder="粘贴浏览器里复制出来的 curl 命令，或一段接口文档"
          className="min-h-20 font-mono text-xs"
        />
        {providers.length === 0 ? (
          <p className="text-sm text-muted-foreground">尚未配置模型供应商，请先到「模型供应商」页配置后再使用 AI 解析；手动填写不受影响。</p>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-0 flex-1 gap-2">
              <Label htmlFor={`parse-model-${uid}`}>解析模型</Label>
              <Select value={modelValue} onValueChange={setModelValue}>
                <SelectTrigger id={`parse-model-${uid}`} className="w-full">
                  <SelectValue placeholder="选择模型" />
                </SelectTrigger>
                <SelectContent>
                  {modelOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="button" variant="secondary" disabled={parsing || !picked || !source.trim()} onClick={onParse}>
              <Sparkles aria-hidden="true" />
              AI 解析并回填
            </Button>
          </div>
        )}
        {parseError ? (
          <p role="alert" className="text-sm text-destructive">
            {parseError}
          </p>
        ) : null}
      </fieldset>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor={`tool-name-${uid}`}>名称</Label>
          <Input id={`tool-name-${uid}`} value={name} onChange={(e) => setName(e.target.value)} required placeholder="get_order" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`tool-description-${uid}`}>描述</Label>
          <Input id={`tool-description-${uid}`} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="查询订单" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`tool-url-${uid}`}>URL</Label>
          <Input
            id={`tool-url-${uid}`}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            type="url"
            required
            placeholder="https://api.example.com/orders/{id}"
            className="font-mono"
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`tool-method-${uid}`}>方法</Label>
          <Input id={`tool-method-${uid}`} value={method} onChange={(e) => setMethod(e.target.value)} required placeholder="GET" className="font-mono" />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`tool-param-location-${uid}`}>参数位置</Label>
          <Select value={paramLocation} onValueChange={(v) => setParamLocation(v as (typeof PARAM_LOCATIONS)[number])}>
            <SelectTrigger id={`tool-param-location-${uid}`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PARAM_LOCATIONS.map((p) => (
                <SelectItem key={p} value={p}>
                  {paramLocationLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <span className="text-sm font-medium">请求头</span>
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setRows((prev) => [...prev, { key: "", value: "" }])}>
              <Plus aria-hidden="true" />
              添加请求头
            </Button>
          </div>
        </div>
        {rows.length > 0 ? (
          <div className="grid gap-2 sm:col-span-2">
            {rows.map((r, i) => (
              <div key={i} className="flex gap-2">
                <Input
                  aria-label="请求头键名"
                  value={r.key}
                  readOnly={r.existing}
                  placeholder="X-API-Key"
                  autoComplete="off"
                  spellCheck={false}
                  className={r.existing ? "w-2/5 font-mono text-muted-foreground" : "w-2/5 font-mono"}
                  onChange={(e) => updateRow(i, { key: e.target.value })}
                />
                <Input
                  aria-label="请求头值"
                  value={r.value}
                  placeholder={r.existing ? `已保存（${r.masked}），留空则保留原值` : "value"}
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 font-mono"
                  onChange={(e) => updateRow(i, { value: e.target.value })}
                />
                <Button type="button" variant="ghost" size="icon" aria-label={r.key ? `删除请求头 ${r.key}` : "删除请求头"} onClick={() => removeRow(i)}>
                  <X aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
        <div className="grid gap-2 sm:col-span-2">
          <Label htmlFor={`tool-schema-${uid}`}>输入 Schema（JSON Schema）</Label>
          <Textarea
            id={`tool-schema-${uid}`}
            rows={6}
            spellCheck={false}
            value={schemaText}
            onChange={(e) => setSchemaText(e.target.value)}
            placeholder={SCHEMA_PLACEHOLDER}
            className="min-h-28 font-mono"
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {editing ? "保存" : "注册"}
          </Button>
        </div>
      </div>
    </form>
  );
}
