// 聊天页独立整屏布局：不带后台顶栏
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return <div className="h-dvh">{children}</div>;
}
