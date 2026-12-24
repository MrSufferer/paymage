import "@fontsource-variable/dm-sans";
import "./globals.css";
import { Shell } from "@/components/shell";

export const metadata = {
  title: "PayMage · Stellar testnet",
  description: "Pay teams in XLM or USDC and verify claims on Stellar Testnet.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
