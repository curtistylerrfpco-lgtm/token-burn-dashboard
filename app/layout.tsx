import type { Metadata } from "next";
import type { ReactNode } from "react";

import "./globals.css";
import "./genealogy.css";

export const metadata: Metadata = {
  title: "Token Burn Dashboard",
  description: "Private allowance and research monitoring.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
