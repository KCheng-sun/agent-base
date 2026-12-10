"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AuthForm({ mode, next }: { mode: "login" | "setup"; next?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch(mode === "setup" ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: fd.get("email"), password: fd.get("password") }),
      });
      if (!res.ok) {
        setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "请求失败");
        return;
      }
      // 只跳站内路径：`//host` 虽以 / 开头，对浏览器来说是外站
      router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/agents");
      router.refresh();
    } catch {
      setError("请求失败");
    } finally {
      setLoading(false);
    }
  }

  // 页头（产品名）与分栏布局在 page.tsx，这里只负责表单卡片
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle>
          <h1 className="text-2xl font-semibold">{mode === "setup" ? "创建首个管理员" : "登录 Agent Base"}</h1>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {mode === "setup" ? "系统中还没有用户，第一个账号将是管理员。" : "自主规划型智能体托管平台"}
        </p>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="grid gap-2">
            <Label htmlFor="email">邮箱</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="password">密码</Label>
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={loading}>
            {mode === "setup" ? "创建管理员" : "登录"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
