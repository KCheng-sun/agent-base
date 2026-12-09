import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Agent Base",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="font-sans">
      <body className="min-h-screen bg-background text-foreground antialiased">{children}</body>
    </html>
  );
}
