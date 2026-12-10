import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Human Made — Bring Back Art",
  description:
    "One canvas. One human. 15 seconds. Make something by hand, together.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
