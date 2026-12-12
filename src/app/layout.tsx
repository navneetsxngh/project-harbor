import type { Metadata } from "next";
import type { ReactNode } from "react";
import { modeBannerText } from "@/lib/mode";
import "./globals.css";

export const metadata: Metadata = {
  title: "Project Harbor",
  description: "Recruiting platform (test build)",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="test-mode-banner" role="status" data-testid="test-mode-banner">
          <strong>TEST MODE</strong> {modeBannerText()}
        </div>
        {children}
      </body>
    </html>
  );
}
