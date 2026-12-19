# Test sonuçları — canlı Monad ana ağ kopyası

19 Aralık 2026, Windows makinede forge 1.11.0 ile, `--rpc-url https://rpc.monad.xyz` (o anki son blok, yaklaşık **132.117.000–132.119.071**). Gerçek Aave V3.7 Pool, aToken’lar ve Morpho Blue; Aave ya da Morpho için sahte kontrat yok; yalnızca T12, T17, T43, T44, T46 uç durumu kurmak için tek bir çağrıyı `vm.mockCall` ile değiştirir; T15 devre kesici için bir test fiyat kaynağı kullanır.

| Paket | Sonuç | Süre | Ham çıktı |
|---|---|---|---|
| `ValvaForkTest` (T1–T46 + ek testler) | **49 / 49 geçti** | 1374 sn | [`forge-test-fork.txt`](forge-test-fork.txt) |
| `ValvaCashForkTest` (nakit kapısı, C1–C6) | **6 / 6 geçti** (C6: 256 fuzz koşusu) | 116 sn | [`forge-test-cash.txt`](forge-test-cash.txt) |
| `ValvaInvariantTest` (I1–I6) | **6 / 6 geçti** · 64 koşu, 2.048 çağrı, 0 revert | 516 sn | [`forge-test-invariant.txt`](forge-test-invariant.txt) |
| `testFuzz_T32` (tur fiyatı kimsenin sınırını aşmaz) | 256 fuzz koşusu geçti | | |
| Gaz raporu | | | [`gas-report.txt`](gas-report.txt) |
| Kontrat boyutu | Valva runtime **24.142 B** (24.576 B sınırına 434 B) · ValvaCash **3.469 B** | | [`sizes.txt`](sizes.txt) |

Kabul kriterleri (§12): T1–T7, T9 ✅ · güvenlik testleri T18–T24 ✅, T33–T36 ✅ · invariant I1–I6 ✅ · Slither ✅ ([triage](slither.md)).

## Gaz (Monad, gerçek Aave + Morpho)

| İşlem | Gaz |
|---|---|
| Tek çift: `settle` + takas aynı işlemde | **1.725.894** |
| `execute(roundId, 20)` (20 çift) | ~13,4–13,7M (işlem başına 30M gaz sınırının altında; tur başına 20 çift güvenli) |
| `settle` (50+50 defter, ön kontrol + fiyat) | ~7,3M |
| `postAsk` / `postBid` | 271k / 243k |
| `cancelAsk` | ~107k (ortalama, önceki tam koşu) |
| `quote` (view) | ~0,45–0,64M (önceki tam koşu) |
| Deploy | 5,41M |

## Testler sırasında bulunan ve düzeltilen konular

1. **syrupUSDC arz tavanı dolu.** Aave’nin syrupUSDC tavanı 75M; 19 Aralık’ta 74.999.999 dolu. Yeni test borçlusu teminat yatıramıyordu (`SupplyCapExceeded`). Testler ve demo kopyası tavanı yalnızca kopyada, Aave risk yöneticisi yetkisiyle kaldırıyor (`_liftCaps`). Valva’nın mantığı buna bağlı değil; ana ağdaki gerçek borçlular zaten pozisyonlu.
2. **Aave yuvarlaması.** USDC yatıran Ayşe’nin aUSDC bakiyesi 1 wei eksik çıkabiliyor; Valva’nın ön kontrolü bunu doğru şekilde “bakiye yetersiz” sayıyor. Arayüz teklifi elde olan bakiyeyle açıyor. Değişken borç da 1–2 wei yukarı yuvarlanıyor: tam borç kadar verilen teklif 2 wei’ye kadar toz bırakır; borçtan büyük teklif borcu tamamen kapatır (T35), arayüz Burak’ın teklifini yukarı yuvarlar.
3. **Kısmen dolmuş teklif, borç bittikten sonra** cezasız kapanır (22.2 #3).
4. **forge 1.11** Monad fork’unu test içinden açmıyor; testler `--fork-url/--rpc-url` ile çalıştırılır.
