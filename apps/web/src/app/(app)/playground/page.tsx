import { redirect } from "next/navigation";

/** 独立 Playground 页已移除：调试走智能体卡片「使用 / 调试」弹窗（目标可选草稿 / 历史版本）。 */
export default function PlaygroundPage() {
  redirect("/agents");
}
