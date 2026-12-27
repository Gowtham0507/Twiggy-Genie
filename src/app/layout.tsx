import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { GenieDrawer } from "@/components/GenieDrawer";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Twiggy Genie — Food Delivery & Safe AI Ordering",
  description:
    "Order food across 6 Indian cities with verified diet & allergen guardrails, live order map simulation, simulated Razorpay UPI checkout, and remote MCP server.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={plusJakarta.variable}>
      <body>
        {children}
        <GenieDrawer />
      </body>
    </html>
  );
}
