import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "DevForge AI — The Autonomous AI Software Development Company",
  description:
    "Describe your idea. Our AI company builds it. DevForge AI coordinates nine specialized AI agents — CEO, PM, Research, Architect, Design, Engineering, QA, Security and DevOps — to plan, generate, test and deliver real software projects.",
  keywords: ["AI", "multi-agent", "code generation", "autonomous development", "DevForge"],
};

export const viewport: Viewport = {
  themeColor: "#07080d",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jetbrains.variable}`}>
      <body>{children}</body>
    </html>
  );
}
