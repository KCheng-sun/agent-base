import { readdirSync } from "node:fs";
import path from "node:path";
import { chromium, request } from "@playwright/test";
import { resetDb } from "../tests/setup";

// dev 模式按需编译：页面（服务器端 + 浏览器端）和接口路由都是首次访问时现编译，一次 2–6 秒
//（冷机器更久），足以拖垮默认 5 秒的断言。开跑前把它们全部走一遍，让编译发生在断言计时之前。
const APP_DIR = path.join(process.cwd(), "src/app");
const NIL_ID = "00000000-0000-4000-8000-000000000000";

/** 把 src/app 下的文件路径换算成网址：去掉路由分组 (xxx)，动态段用占位 id。 */
function toUrlPath(file: string): string {
  return file
    .split(path.sep)
    .filter((seg) => !/^\(.*\)$/.test(seg))
    .map((seg) => (/\[\w+\]/.test(seg) ? NIL_ID : seg))
    .join("/")
    .replace(/\/$/, "");
}

function collect(name: string): string[] {
  return readdirSync(APP_DIR, { recursive: true })
    .map(String)
    .filter((f) => f.split(path.sep).at(-1) === name)
    .map((f) => toUrlPath(path.relative(APP_DIR, path.dirname(f))))
    .sort();
}

export default async function globalSetup() {
  await resetDb();
  const baseURL = `http://localhost:${process.env.E2E_PORT}`;
  // 临时账号只为拿到会话；每个用例的 beforeEach 都会重置数据库
  const account = { email: "warmup@example.com", password: "warmup-password" };
  const api = await request.newContext({ baseURL });
  await api.post("/api/auth/setup", { data: account });
  await api.post("/api/auth/login", { data: account });
  const storageState = await api.storageState();

  // 接口：没有任何路由实现 PUT，Next 先加载模块再判断方法 → 405，触发编译且不执行处理逻辑
  // 冷启动要编译全部路由，机器忙时 30 秒不够
  await Promise.all(collect("route.ts").map((p) => api.fetch(p, { method: "PUT", timeout: 120_000 })));
  await api.dispose();

  const browser = await chromium.launch();
  const page = await browser.newPage({ baseURL, storageState });
  for (const p of collect("page.tsx")) {
    await page.goto(p === "" ? "/" : p);
    // 对话页等可能挂着长连接，等不到空闲也不影响预热目的
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
  }
  await browser.close();
}
