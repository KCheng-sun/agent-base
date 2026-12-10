// 聊天页独立整屏布局：不带后台外壳（侧边栏与页头）
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return <div className="h-dvh">{children}</div>;
}
