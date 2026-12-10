import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export const metadata: Metadata = {
  title: "Agent Base",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="font-sans">
      <body className="min-h-screen bg-background text-foreground antialiased">
      {/* shadcn Sidebar 与各处 Tooltip 共用一个 Provider */}
      <TooltipProvider>{children}</TooltipProvider>
      {/* 操作反馈提示：顶部居中，避开视线离开弹窗后还要去角落找 */}
      <Toaster position="top-center" />
    </body>
    </html>
  );
}
