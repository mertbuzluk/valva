import { RadarStrip } from "@/components/RadarStrip";
import { Exchange } from "@/components/Exchange";
import { TryAddress } from "@/components/TryAddress";

export default function Home() {
  return (
    <>
      <h1>Kasa boşken de çıkış var.</h1>
      <p className="sub">
        Aave’de parasını çekemeyen yatırımcı (Ayşe) ile borcunu kapatmak isteyen ama nakdi olmayan borçlu (Burak), Monad’da tek
        işlemde buluşur: ya ikisi birden kurtulur, ya hiçbir şey olmaz. Kasadaki nakde dokunulmaz.
      </p>
      <RadarStrip />
      <div style={{ height: 16 }} />
      <Exchange />
      <div style={{ height: 16 }} />
      <TryAddress />
    </>
  );
}
