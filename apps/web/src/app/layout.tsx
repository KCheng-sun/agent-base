import type { Metadata } from "next";
import "./globals.css";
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
    </body>
    </html>
  );
}
