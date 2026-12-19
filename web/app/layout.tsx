import type { Metadata } from "next";
import "./globals.css";
import { Instrument_Serif, Inter, JetBrains_Mono } from "next/font/google";
import { Nav } from "@/components/Nav";
import { NetworkBanner, NetworkProvider } from "@/components/NetworkContext";
import { ContractFooter } from "@/components/ContractFooter";

const serif = Instrument_Serif({ subsets: ["latin", "latin-ext"], weight: "400", style: ["normal", "italic"], variable: "--font-serif" });
const sans = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin", "latin-ext"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Valva — Kasa boşken de çıkış var",
  description: "Aave'de parasını çekemeyen yatırımcılarla borcunu kapatmak isteyen borçluları Monad'da tek işlemde eşleştiren çıkış pazarı.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <NetworkProvider>
          <Nav />
          <NetworkBanner />
          <main>
            <div className="wrap">{children}</div>
          </main>
          <ContractFooter />
        </NetworkProvider>
      </body>
    </html>
  );
}
