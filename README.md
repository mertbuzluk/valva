# Valva

**Kasa boşken de çıkış var.** · *An exit door that never touches the empty vault.*

Valva, Aave’de parasını çekemeyen yatırımcılarla borcunu kapatmak isteyen borçluları **Monad’da tek işlemde** eşleştiren, izin gerektirmeyen bir çıkış pazarıdır. Aave’de hiçbir değişiklik gerektirmez; Aave V3.7 ve Morpho Blue’nun mevcut fonksiyonlarını kullanır.

> Valva, Latincede çift kanatlı bir kapının kanadı demektir; İngilizcedeki *valve* (vana) kelimesi de buradan gelir.

- **Blockchain:** Monad ana ağı (chain ID 143) · **Kategori:** DeFi / likidite altyapısı
- **Teknoloji:** Solidity, Foundry, Aave V3.7, Morpho Blue, TypeScript, Next.js, viem, Vercel AI Gateway
- **Canlı demo:** _(yayından sonra buraya eklenecek)_

---

## Problem

Aave kimsenin yönetmediği otomatik bir borç havuzudur. Havuzdaki paranın neredeyse tamamı borçtayken kasa boşalır ve yatırımcı parasını çekemez.

- Monad, Aralık 2026: Aave USDC havuzunda **79,4 milyon $** yatırılmış, sadece **~7,6 milyon $** çekilebilir (%90,4 dolu).
- Nisan 2026, Ethereum: Kelp DAO saldırısı sonrası hemen çıkmak isteyenler alacaklarını **~%23 zararına** sattı.

Aynı anda havuzda borcunu kapatmak isteyen ama nakdi olmayan borçlular da vardır (syrupUSDC / USDe teminatlı kaldıraç kullanıcıları). İki grubun derdi birbirinin çözümüdür ama Aave’de buluşacakları bir yer yoktur. Valva bu buluşma yeridir.

## Nasıl çalışır

1. **Ayşe** (yatırımcı) çıkış teklifi verir: “1.000 USDC alacağımı veriyorum, karşılığında net en az şu değerde teminat kabul ederim.” (`postAsk`)
2. **Burak** (borçlu) kapatma teklifi verir: “1.000 USDC borcumu kapatmak istiyorum, karşılığında en fazla şu değerde teminat veririm.” (`postBid`)
3. Her turda tüm teklifler için **tek bir adil fiyat** bulunur (`settle`).
4. Takas tek işlemde olur, Morpho’nun ücretsiz anlık borcunun içinde:
   `repay(Burak’ın borcu) → aTeminat Burak’tan → teminat Ayşe’ye → aUSDC Ayşe’den → withdraw(USDC) → anlık borç geri`
   Bir adım bile tutmazsa sadece o çift geri alınır.

Kasadaki nakde dokunulmaz. Katılımcılar para kilitlemez, sadece teklif kadar izin (approve) verir ve küçük bir MON depozitosu yatırır.

### Havuz boşalır mı? (Ayşe ve Burak örneği)

Havuz: 100 $ yatırılmış, 90 $ borçta, 10 $ nakit. Ayşe 1 $ ile çıkmak, Burak 1 $ borcunu kapatmak istiyor.

|  | Valva olmadan | Valva ile |
|---|---|---|
| Ne oluyor? | Burak rehinini borsada zararına satıp öder, Ayşe sırada bekleyip çeker | Alacak ile borç tek işlemde birbirinden düşülür |
| Havuzun son hali | 99 / 89 / 10 | 99 / 89 / 10 |
| Maliyet | Satış kaybı, belirsiz bekleme | Kayıp yok, bekleme yok |

Valva havuzu boşaltmaz; çıkışı ucuzlatır ve hızlandırır.

## Ürün

| Katman | Ne yapar | Kod |
|---|---|---|
| **VALVA** | Eşleştirme kontratı: defter, ön kontrol, tek fiyat, anlık borçla takas | [`contracts/src/Valva.sol`](contracts/src/Valva.sol) |
| **RADAR** | Monad Aave USDC havuzunun gerçek durumu (ana ağdan canlı) + Valva defteri ve turları | [`web/app/radar`](web/app/radar/page.tsx), [`/api/radar`](web/app/api/radar/route.ts) |
| **TOPLU TUR** | 50 yatırımcı + 50 borçlu tek turda; Burak’lar ana ağdaki gerçek Aave borçluları | [`scripts/toplu-tur.ts`](scripts/toplu-tur.ts), [`web/app/tur`](web/app/tur/page.tsx) |
| **ASİSTAN** | Pozisyonu zincirden okuyup sade Türkçeyle anlatır; rakamları kod hesaplar | [`/api/asistan`](web/app/api/asistan/route.ts), [`lib/assistant.ts`](web/lib/assistant.ts) |

Diğer parçalar: keeper ([`scripts/keeper.ts`](scripts/keeper.ts)), gerçek borçlu tarayıcı ([`scripts/find-borrowers.ts`](scripts/find-borrowers.ts)), Tenderly demo ağı kurulumu ([`scripts/tenderly-setup.ts`](scripts/tenderly-setup.ts)), demo cüzdanı / tur / bot / simülasyon API’leri ([`web/app/api`](web/app/api)).

## Nasıl çalıştırılır

Gerekenler: [Foundry](https://getfoundry.sh), Node.js 20+, git. **Hiçbir gizli anahtar gerekmez** (herkese açık Monad RPC ve anvil’in açık test cüzdanları yeterli).

```bash
git clone --recurse-submodules https://github.com/mertbuzluk/valva && cd valva
cp .env.example .env
make demo
```

`make demo` Monad ana ağının yerel kopyasını (anvil fork) başlatır, Valva’yı kurar, bot pozisyonlarını ve tekliflerini hazırlar, siteyi açar: <http://localhost:3000/radar>.

Sadece testler:

```bash
cd contracts && forge test --fork-url https://rpc.monad.xyz -vv
```

Testler **o anki gerçek Monad ana ağ durumuna karşı** koşar: gerçek Aave V3.7 Pool, gerçek aToken’lar, gerçek Morpho Blue. Kodda Aave ya da Morpho için sahte kontrat (mock) yoktur.

> Not: 19 Aralık 2026 itibarıyla Aave’nin syrupUSDC arz tavanı (75M) ana ağda dolu. Testler ve demo kopyası, yeni sentetik borçlu açabilmek için **sadece kopyada** tavanı Aave risk yöneticisinin yapacağı şekilde kaldırır (`_liftCaps`, `Demo.liftCaps`). Valva’nın mantığı buna bağlı değildir; ana ağdaki gerçek borçlular zaten pozisyonludur. Yeni forge sürümleri Monad fork’unu test içinden açmadığı için `--fork-url` ile çalıştırın.

Diğer komutlar: `make toplu-tur` (50+50 tur, sonucu `web/public/tur-replay.json`’a yazar), `make keeper`, `npm run find-borrowers`, `npm run tenderly-setup`.

### Demo ve gerçek ağ farkı

| Parametre | Demo (kopya) | İleride ana ağ ilk açılış |
|---|---|---|
| En küçük teklif (`minOrder`) | 100 USDC | 10 USDC |
| En büyük teklif (`maxOrder`) | sınırsız | 1.000 USDC |
| Teklif bekleme süresi (`minOrderAge`) | **1 blok** | **20 blok** (~6 sn) |

Tenderly demo ağı blokları işlem geldikçe üretebildiği için bekleme süresi demoda 1 bloktur; “Turu çalıştır” gerekiyorsa sunucu tarafında blok ilerletir. Bunlar kurucu (constructor) parametresidir, kod değişmez.

## Mimari

- **Zincir üstü:** tek kontrat `Valva.sol` (Morpho geri çağrısı dahil). Dış kontratlar: Aave V3.7 Pool, AaveOracle, aToken ve değişken borç token’ları, Morpho Blue. Tüm dış adresler `immutable`.
- **Zincir dışı:** keeper (TypeScript), Next.js arayüzü + API route’ları (Vercel), ana ağ kopyası (yerelde anvil, canlıda Tenderly Virtual TestNet).
- **Fiyat:** Aave’nin fiyat kaynağından (`AaveOracle`) “bps of oracle value”. syrupUSDC için kaynak Maple’daki iç değeri izler; borsada alım satımla oynatılamaz.
- **Tur fiyatı:** ask’ler (ücret dahil brüt limit) artan, bid’ler azalan sıralanır; iki işaretçiyle eşleştirilir, kısmi dolum olur. Fiyat = son eşleşen ask ile bid limitlerinin ortalaması. Herkes kendi limitinden iyi ya da eşit fiyat alır.
- **Ekonomi:** eşleşen tutarın binde 1’i teminattan; ücretin %20’si turu çalıştırana (keeper), %80’i hazineye. Sahte/geçersiz tekliflerin depozitosu zarar gören karşı tarafa. Token yok.

## Güvenlik

> **Dürüst not:** Bu tasarım yarışma demosu içindir ve Monad ana ağının kopyası üzerinde çalışır; gerçek para kullanılmaz. Kontrat bağımsız bir güvenlik denetiminden geçmedi. Gerçek ağa çıkmadan önce denetim gerekir.

Uygulanan kurallar (şartname 22.0–22.4):

- **Makbuz devri sırası sabit** (22.0): repay → aTeminat transferFrom → teminat Ayşe’ye → aUSDC transferFrom → withdraw → anlık borç geri. Borç kapanmadan teminat makbuzu alınamaz (Aave sağlık kontrolü), makbuz cebe girmeden withdraw çağrılmaz.
- **`from` ve `amount` dışarıdan verilemez:** her `transferFrom` sadece defterdeki eşleşmiş teklifin sahibinden ve sadece eşleşen miktar kadar yapılır. İzin ne kadar büyük olursa olsun fazlası çekilemez.
- **Bakiye farkıyla doğrulama** (±1 wei), **alıcı korumaları** (Ayşe’nin net minimumu ücretten sonra kontrol edilir, Burak’ın tavanı ücret dahil), **kontratta para kalmaz** (USDC/aUSDC/teminat sıfır; sadece ücret hesabı).
- **Geri çağrı koruması:** `onMorphoFlashLoan` yalnızca Morpho çağırırsa ve beklenen `(roundId, pairIndex, amount)` özeti geçici depolamada (TSTORE) varsa çalışır; tek kullanımlık. Tüm dış fonksiyonlarda `nonReentrant` (transient).
- **Ön kontrol fiyattan önce** (S4): izin/bakiye/borç/süre/yaş kontrol edilir; geçersiz teklif fiyatı kaydıramaz. Sahte teklifin depozitosu zarar gören karşı tarafa gider, keeper’a değil.
- **Çift bazında izolasyon:** her çift `try/catch` içinde; bir çiftin başarısızlığı diğerlerini etkilemez. Aave kaynaklı beklenmedik hatada ceza kesilmez (S6).
- **Defter:** pazar başına 50 alış + 50 satış; fiyat önceliği, dışarı itilen teklif bekleme listesine alınır ve yer açılınca geri döner (S5). Teklif yaşı, son geçerlilik zamanı, 100 USDC altı kalanın kapanması (S8).
- **20 çifte kadar** turlarda settle ve execute aynı işlemde (arada pencere yok); büyük turlar 20’lik gruplarla.
- **Devre kesici:** Aave fiyatı ile ikinci kaynak arasındaki fark %1’i en az 10 blok aşarsa pazar bekletilir (ceza yok). Aave rezervi durdurulmuşsa tur ertelenir.
- **Yönetici yetkisi sınırlı:** kontrat güncellenemez; yönetici sadece Aave’de listeli bir varlığı pazar olarak ekleyebilir ve yeni teklifleri durdurabilir. İptal ve depozito çekme her zaman açık. Hazine adresi `immutable`.
- **Pull ödemeler:** MON depozito iadeleri ve ücretler kullanıcı tarafından çekilir (`withdrawDeposit`, `claimFee`); revert eden bir alıcı turu durduramaz.
- **Arayüz** asla sınırsız izin istemez; kontrat adresi her sayfanın altında yazar. **Asistanın** anahtarı yoktur, işlem oluşturamaz, imza isteyemez; ekrandaki tutar/fiyat koddan gelir. LLM anahtarı sadece sunucu tarafında (`NEXT_PUBLIC_` asla), hız sınırı ve şablon moduna düşüş var.

### Testler ve araçlar

**Sonuç (19 Aralık 2026, canlı Monad ana ağ kopyası):** 44/44 fork testi ve 6/6 invariant geçti; tek çift takas (settle + takas) 1,72M gaz, 20 çiftlik grup ~13,5M gaz. Ayrıntı: [`docs/test-results.md`](docs/test-results.md).

| Ne | Nerede |
|---|---|
| Fork testleri T1–T41 (gerçek Monad durumu) | [`contracts/test/Valva.fork.t.sol`](contracts/test/Valva.fork.t.sol) |
| Invariant testleri I1–I6 | [`contracts/test/Valva.invariant.t.sol`](contracts/test/Valva.invariant.t.sol) |
| Test çıktısı, gaz raporu | [`docs/test-results.md`](docs/test-results.md) |
| Slither (kritik/yüksek gerçek bulgu yok) | [`docs/slither.md`](docs/slither.md) |
| Ön doğrulama (19 Aralık, gerçek Aave ile adım adım takas) | [`docs/preflight.md`](docs/preflight.md) |

Invariant’lar: I1 tur sonunda kontrat bakiyesi sıfır (ücret hariç) · I2 kimse kendi sınırından kötü fiyat almaz · I3 teklif miktarından fazla dolmaz · I4 giren = çıkan + ücret · I5 kullanıcı her zaman iptal edip depozitosunu çekebilir · I6 eşleşmeyen kullanıcının bakiyesi değişmez.

### Bilinçli olarak kabul edilen riskler

- syrupUSDC’nin gerçek değeri düşerse (ör. Maple’da temerrüt) oracle bunu geç gösterebilir. Ayşe hangi teminatı aldığını bilerek seçer; arayüz bunu gösterir.
- Ayşe’ye aTeminat verilirse (kasada teminat nakdi yoksa) Aave bunu onun hesabında otomatik teminat yapabilir.
- Kontrat USDC kara listesine alınırsa sistem durur; fonlar yine kullanıcıların cüzdanındadır.
- Wash trading kârsızdır: %0,1 ücret ödenir, keeper’a bunun %20’si döner.
- Kullanıcı iptal ederken teklifi o anda bir tura girerse takas, kullanıcının kendi belirlediği fiyat sınırı içinde gerçekleşir. Bu bir zarar değildir.

## Adresler — Monad ana ağı (chain 143)

| Kontrat | Adres |
|---|---|
| Aave Pool | [`0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef`](https://monadscan.com/address/0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef) |
| Aave PoolAddressesProvider | [`0x34793Fb9935F7bB5E5aE920fb963F39063E7A615`](https://monadscan.com/address/0x34793Fb9935F7bB5E5aE920fb963F39063E7A615) |
| AaveOracle | [`0x0c02b2c2038066C10Eab8fe1D5Cdb73d5a78A1Bf`](https://monadscan.com/address/0x0c02b2c2038066C10Eab8fe1D5Cdb73d5a78A1Bf) |
| Aave ProtocolDataProvider | [`0xB65A68B98274ef7D9a60E0C0747dD1BEc3D32fad`](https://monadscan.com/address/0xB65A68B98274ef7D9a60E0C0747dD1BEc3D32fad) |
| USDC | [`0x754704Bc059F8C67012fEd69BC8A327a5aafb603`](https://monadscan.com/address/0x754704Bc059F8C67012fEd69BC8A327a5aafb603) |
| aUSDC | [`0x35a73BAcb179d3740395A3ceCc87FF2e581d6042`](https://monadscan.com/address/0x35a73BAcb179d3740395A3ceCc87FF2e581d6042) |
| varDebt USDC | [`0x9F555aB84C4e0a531B50283f09Dba7A97134c4e4`](https://monadscan.com/address/0x9F555aB84C4e0a531B50283f09Dba7A97134c4e4) |
| syrupUSDC | [`0xaB6e5a0C3799d020c790D34F7B2C02639e238AF7`](https://monadscan.com/address/0xaB6e5a0C3799d020c790D34F7B2C02639e238AF7) |
| aSyrupUSDC | [`0xbc2A1FA0069e59e2552Ab40889520c7b0D413D9B`](https://monadscan.com/address/0xbc2A1FA0069e59e2552Ab40889520c7b0D413D9B) |
| USDe | [`0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34`](https://monadscan.com/address/0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34) |
| aUSDe | [`0x37cAbe3eDD86165886877Cc8b6Be10269f21893d`](https://monadscan.com/address/0x37cAbe3eDD86165886877Cc8b6Be10269f21893d) |
| Morpho Blue | [`0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee`](https://monadscan.com/address/0xD5D960E8C380B724a48AC59E2DfF1b2CB4a1eAee) |

Aave adresleri Aave’nin resmi adres defterinden (AaveV3Monad). **Valva kontratı:** demo ağında kurulu (adres sitenin altında yazar); ana ağa kurulmadı.

## Ana ağa çıkmak için ne gerekir

Kod değişmez. Gereken adımlar:

1. Bağımsız güvenlik denetimi.
2. `forge script script/Deploy.s.sol --rpc-url https://rpc.monad.xyz --broadcast` (~1 MON), ilk açılış parametreleriyle (`MIN_ORDER=10e6 MAX_ORDER=1000e6 MIN_ORDER_AGE=20`).
3. Sitede kontrat adresini ve ağı ana ağ olarak ayarlamak (tek ortam değişkeni: `NEXT_PUBLIC_MAINNET_VALVA_ADDRESS`).
4. Sınırlı tutarla aşamalı açılış.

Sitedeki ağ anahtarı **“Monad ana ağı”** konumunda aynı uygulama gerçek ağa bağlanır: MetaMask ile gerçek pozisyon ve gerçek fiyatla hesaplanan teklif görünür, “Gönder” butonu kapalıdır.

## Neden blokzincir, neden Monad?

- Alacak, borç ve rehin zaten Aave’nin içinde, zincirde. Bunları değiştirebilecek tek yer zincir.
- “Ya hepsi ya hiçbiri” garantisi ancak tek bir zincir işlemiyle verilebilir; merkezi bir aracı önce iki tarafın parasını emanet almak zorunda kalırdı.
- Problem Monad’daki gerçek Aave havuzunda yaşanıyor. Monad’ın hızı ve düşük maliyeti kriz anında sık turlarla çok sayıda kişiyi saniyeler içinde eşleştirmeyi mümkün kılıyor.

## Benzer çözümler

Nisan 2026’da Fluid, Aave’nin ETH havuzu kilitlendiğinde ETH için benzer bir acil çıkış yolu kurdu ve fikrin işe yaradığını gösterdi. VALVA bu yaklaşımı dolar varlıkları için Monad’a taşır: aracı kasa olmadan, her turda arz ve talepten çıkan tek fiyatla ve her zaman açık bir pazar olarak.

## Dürüst sınırlar

- Ayşe nakit değil, değerli bir varlık alır; syrupUSDC’yi nakde çevirmek Ethereum’a taşıma ve Maple sırası gerektirebilir.
- Sadece faiz için bekleyen yatırımcının Valva’ya ihtiyacı yok; asıl müşteri zarardan korkan yatırımcı.
- Monad’da %100 kilitlenme kaydı bulunamadı; en ağır kilitlenme Ethereum’da yaşandı. Borçlu tarafı birkaç büyük borçluya bağlı.
- Aave ileride Monad’da V4’e geçerse Valva’nın V4 sürümü gerekir.
- Canlı demo Tenderly’ye bağlıdır; çalışmazsa site tur tekrarı moduna geçer. Ücretsiz yapay zeka kredisi biterse asistan şablon moduna geçer.

## Sonraki adımlar

- **Faiz avcısı** (`postTake`): borcu olmayan syrupUSDC/USDe sahipleri, havuz doluyken yüksek faiz kazanmak için Ayşe’nin aUSDC’sini alır; borçlu az olduğunda ikinci karşı taraf. Talep riski gerekçesi: havuz dolunca borç faizi yükselir ve borçlular borcunu kapatmak ister; iki taraf genellikle aynı anda doğar (Kasım 2026 Monad: yatırılan %50,7, borç %50,4 azaldı).
- **Aave anlık borcu yedeği** (`flashLoanSimple`, Morpho’da yeterli USDC yoksa).
- sUSDe üçüncü pazar, USDT0 ikinci borç varlığı.

---

Monad Blitz Kayseri · 19 Aralık 2026
