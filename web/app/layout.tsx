import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@/components/Nav";
import { NetworkBanner, NetworkProvider } from "@/components/NetworkContext";
import { ContractFooter } from "@/components/ContractFooter";

export const metadata: Metadata = {
  title: "Valva — Kasa boşken de çıkış var",
  description: "Aave'de parasını çekemeyen yatırımcılarla borcunu kapatmak isteyen borçluları Monad'da tek işlemde eşleştiren çıkış pazarı.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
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
