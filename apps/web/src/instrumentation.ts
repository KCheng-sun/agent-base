/**
 * Next 服务器启动时执行（dev 与生产容器同路径）。
 * instrumentation 会同时编译 nodejs 与 edge 两个运行时变体：Node 专属检查放动态
 * import 的子模块里，edge 变体直接返回。
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { registerNodejs } = await import("./instrumentation-nodejs");
  await registerNodejs();
}
