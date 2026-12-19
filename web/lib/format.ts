export const fmtUsd = (x: number, digits = 1) => {
  if (Math.abs(x) >= 1e6) return `${(x / 1e6).toLocaleString("tr-TR", { maximumFractionDigits: digits })} milyon $`;
  return `${x.toLocaleString("tr-TR", { maximumFractionDigits: 0 })} $`;
};
export const fmtNum = (x: number, d = 2) => x.toLocaleString("tr-TR", { maximumFractionDigits: d });
export const fmtPct = (x: number, d = 1) => `%${x.toLocaleString("tr-TR", { maximumFractionDigits: d })}`;
export const fmtBps = (bps: number) => (bps / 100).toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 2 });
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
