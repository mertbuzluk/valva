# Valva

**Kasa boşken de çıkış var.**

Aave'de parasını çekemeyen yatırımcı ile borcunu kapatmak isteyen borçluyu **Monad'da tek işlemde** buluşturan, izin gerektirmeyen bir çıkış pazarı. Aave'de hiçbir değişiklik gerekmez, kimse kimseye para emanet etmez, kasadaki nakde dokunulmaz.

**Canlı site: <https://valva.vercel.app>** · `Monad ana ağı (chain 143)` · `Aave V3.7` · `Morpho Blue` · `Solidity / Foundry` · `Next.js` · **55 test + 6 invariant gerçek Monad ana ağ kopyasında geçti**

---

## 30 saniyede Valva

| Soru | Cevap |
|---|---|
| **Sorun ne?** | Aave havuzundaki paranın neredeyse tamamı borçtayken kasa boşalır, yatırımcı parasını çekemez. Monad'da Aralık 2026'da USDC havuzunda **79,4M $** yatırılmış, çekilebilen **~7,6M $** (%90,4 dolu). |
| **Kimin derdi?** | **Ayşe** (yatırımcı) çıkmak istiyor ama kasada nakit yok. **Burak** (borçlu) borcunu kapatmak istiyor ama elinde nakit yok, sadece teminatı var. |
| **Valva ne yapıyor?** | İkisini eşleştiriyor: Burak'ın borcu Ayşe'nin alacağıyla kapanıyor, Ayşe karşılığında Burak'ın teminatını alıyor. Tek işlem, ya hep ya hiç. |
| **Kim ne kazanıyor?** | Ayşe kendi belirlediği fiyatın altına inmeden, sıra beklemeden çıkıyor. Burak teminatını borsada zararına satmadan borcunu kapatıyor. Havuz boşalmıyor. |
| **Neden yeni?** | Bugün piyasada **dolar varlıkları için, aracı kasa olmadan, mevcut Aave pozisyonlarını doğrudan eşleştiren** bir pazar yok. Ayrıntı: [Bu daha önce yapılmadı mı?](#4-bu-daha-önce-yapılmadı-mı) |
| **Çalışıyor mu?** | Evet. Gerçek Aave ve gerçek Morpho üzerinde, sahte kontrat olmadan: **49/49 eşleştirme testi, 6/6 nakit kapısı testi, 6/6 invariant**, fuzz testleri. Slither uyarıları tek tek incelendi, gerçek açık yok. |

---

## İçindekiler

1. [Problem](#1-problem)
2. [Çözüm: Ayşe ile Burak](#2-çözüm-ayşe-ile-burak)
3. [Tek işlemde ne oluyor?](#3-tek-işlemde-ne-oluyor)
4. [Bu daha önce yapılmadı mı?](#4-bu-daha-önce-yapılmadı-mı)
5. [Jürinin soracağı sorular](#5-jürinin-soracağı-sorular)
6. [Kanıt: testler ve ölçümler](#6-kanıt-testler-ve-ölçümler)
7. [Nasıl denenir](#7-nasıl-denenir)
8. [Güvenlik](#8-güvenlik)
9. [Mimari ve repo haritası](#9-mimari-ve-repo-haritası)
10. [Adresler](#10-adresler)
11. [Yol haritası](#11-yol-haritası)

---

## 1. Problem

Aave kimsenin yönetmediği otomatik bir borç havuzudur. Yatırımcılar para yatırır, borçlular teminat gösterip borç alır. Paranın büyük kısmı borçtayken kasada çekilecek nakit kalmaz.

| Gerçek veri | Rakam |
|---|---|
| Monad Aave USDC havuzu, Aralık 2026 | 79,4M $ yatırılmış, ~7,6M $ çekilebilir (**%90,4 dolu**). Zincirden okunan değer: [`docs/preflight.md`](docs/preflight.md); canlısı sitedeki RADAR'da |
| Nisan 2026, Ethereum (Kelp DAO saldırısı sonrası) | Hemen çıkmak isteyenler alacaklarını **~%23 zararına** sattı |

Kasa dolunca yatırımcının bugün elindeki seçenekler:

| Seçenek | Sorun |
|---|---|
| Sırada beklemek | Ne zaman çıkacağı belli değil. Kriz anında beklemek en büyük risk. |
| Alacağını (aUSDC) borsada satmak | Monad'da aUSDC için derin bir piyasa yok; olan yerde de indirimli satılıyor. |
| Borçluların kendiliğinden ödemesini ummak | Borçlu ödemek için teminatını borsada zararına satmak zorunda. |

Aynı anda havuzda **borcunu kapatmak isteyen ama nakdi olmayan borçlular** var (syrupUSDC / USDe teminatlı kullanıcılar). İki grubun derdi birbirinin çözümü, ama Aave'de buluşacakları bir yer yok. **Valva bu buluşma yeri.**

## 2. Çözüm: Ayşe ile Burak

1. **Ayşe** teklif verir: "1.000 USDC alacağımı veriyorum, karşılığında en az şu değerde teminat kabul ederim."
2. **Burak** teklif verir: "1.000 USDC borcumu kapatmak istiyorum, karşılığında en fazla şu değerde teminat veririm."
3. Her turda bütün teklifler için **herkese aynı, tek bir adil fiyat** bulunur (borsa açılış seansı gibi).
4. Eşleşen her çift **tek işlemde** takas edilir. Bir adım tutmazsa o çift hiç olmamış sayılır.

Katılımcılar Valva'ya para yatırmaz. Sadece teklif kadar izin (approve) verir ve küçük bir MON depozitosu bırakır (sahte teklifi caydırmak için, iptal edince geri alınır).

**Havuz boşalır mı?** Hayır. Örnek: 100 $ yatırılmış, 90 $ borçta, 10 $ nakit. Ayşe 1 $ ile çıkıyor, Burak 1 $ borcunu kapatıyor.

|  | Valva olmadan | Valva ile |
|---|---|---|
| Ne oluyor? | Burak teminatını zararına satıp öder, Ayşe sırada bekler | Alacak ile borç tek işlemde birbirinden düşülür |
| Havuzun son hali (yatırılan / borç / nakit) | Burak öder, Ayşe çeker: 99 / 89 / 10 | 99 / 89 / 10 |
| Maliyet | Satış kaybı (Nisan 2026 krizinde ~%23), belirsiz bekleme | Ayşe'nin kendi koyduğu sınır (ör. %99,5) + %0,1 ücret; en kötü ihtimal %95, bekleme yok |

Valva havuzu boşaltmaz; çıkışı **ucuzlatır ve hızlandırır**.

## 3. Tek işlemde ne oluyor?

Takas için gereken geçici nakit Morpho Blue'nun **ücretsiz anlık borcundan** (flash loan) gelir ve aynı işlemde geri ödenir.

```mermaid
sequenceDiagram
    participant K as Keeper (herkes olabilir)
    participant V as Valva
    participant M as Morpho Blue
    participant A as Aave
    K->>V: settle() / execute()
    V->>M: anlık borç al (USDC)
    M->>V: onMorphoFlashLoan
    V->>A: 1. Burak'ın borcunu öde (repay)
    V->>A: 2. Burak'ın teminat makbuzunu al, teminatı Ayşe'ye çek
    V->>A: 3. Ayşe'nin aUSDC'sini al, USDC olarak çek (withdraw)
    V->>M: anlık borcu geri öde
    Note over V: Kontratta para kalmaz. Bir adım bile tutmazsa sadece o çift geri alınır.
```

Sıra bilinçli olarak sabittir: borç kapanmadan teminat alınamaz (Aave'nin kendi sağlık kontrolü), makbuz cebe girmeden para çekilmez.

---

### Hemen nakit lazımsa: nakit kapısı (ValvaCash)

Valva'nın ana yolu Ayşe'yi **kendi belirlediği fiyattan** çıkarır: alacağı karşılığında dolar bazlı bir varlık (syrupUSDC / USDe) alır. Ama bazı yatırımcıların bugün **USDC** ihtiyacı vardır. Onlar için yanında ikinci bir kapı var:

1. Elinde USDC olan herkes kalıcı bir alış teklifi koyar: "Aave alacağını (aUSDC) %99,2'den alırım." Fiyat %90–%100 arasında olmak zorunda; alıcı teklifini değiştiremez, sadece iptal eder.
2. Arayüz Ayşe'ye o an parası ve izni yeten en iyi teklifi gösterir, Ayşe ona **anında** satar. Tek işlemde aUSDC alıcıya, USDC Ayşe'ye geçer (%0,1 ücret).
3. Alıcı neden alır? Kriz anında havuzun faizi çok yüksektir ve alıcı bu faizi kazanır. Kasa dolunca da alacağını **tam değerinden** çeker. %0,8'lik indirim de onun kârıdır.

Burada da para emanet tutulmaz. İki taraf sadece izin verir, kontratta hiçbir şey kalmaz. Fiyat kaynağı gerekmez, çünkü aUSDC Aave içinde 1:1 USDC'dir. Ayşe satarken kendi en düşük fiyatını da yazar; teklif o arada iptal edilip başka bir teklif gelse bile bu fiyatın altında satış hiç gerçekleşmez. Alıcının parası veya izni yetmezse işlem tamamen geri döner (C3 testi). Alıcılar kriz faizini kazanmak isteyen USDC sahipleri, piyasa yapıcılar ve açılışta hazine olabilir. Kontrat: [`contracts/src/ValvaCash.sol`](contracts/src/ValvaCash.sol).

| Ayşe'nin ihtiyacı | Kapı | Ne alır |
|---|---|---|
| Zarar etmeden riskli havuzdan çıkmak | Valva turu | syrupUSDC / USDe (değerini korur, faiz getirir) |
| Bugün nakit | Nakit kapısı | USDC, alıcının fiyatından (ör. %99,2), anında |

## 4. Bu daha önce yapılmadı mı?

Kısa cevap: **Bu problemin parçalarına dokunan çözümler var, ama hiçbiri Valva'nın yaptığını yapmıyor.** Valva yeni bir borç ürünü değil; mevcut Aave pozisyonları için bir **çıkış pazarı**.

| Var olan çözüm | Ne yapıyor | Neden bu problemi çözmüyor |
|---|---|---|
| **Fluid'in Nisan 2026 acil çıkışı** | Aave ETH havuzu kilitlenince ETH için çıkış yolu açtı | Sadece ETH, sadece Ethereum ve L2'ler, kendi kasası aracı olarak arada duruyor ve ücretli (~%2). Monad'da ve dolar varlıklarında yok. Fikrin işe yaradığını gösterdi, Valva bunu kalıcı ve aracısız hale getiriyor. |
| **Aave "teminatla borç ödeme"** | Borçlu teminatını DEX'te satıp borcunu öder | Teminat borsada satılır: kayma ve fiyat kaybı borçluya kalır, yatırımcının çıkışına hiçbir katkısı yok. |
| **Sabit vadeli borç pazarları** (Term Finance, Morpho Midnight, Loopscale vb.) | Borç veren ile borç alanı **yeni bir borç için** eşleştirir | Yeni borç açar; Aave'de **zaten var olan** alacak ve borcu kapatmaz. Kilitli kasadan çıkış sağlamaz. |
| **aToken ikincil piyasası** (DEX havuzları) | aUSDC'yi başka birine satmak | Monad'da derin bir aUSDC piyasası yok. Olan yerlerde kriz anında indirimli satış demek (Nisan 2026: ~%23 kayıp). |
| **Gerçek dünya borç pazarları** (ör. Cycles Protocol) | Şirketler arası borçları netleştirir | Zincir dışı fatura borçları; DeFi havuz kilitlenmesiyle ilgisi yok. |
| **Sırada beklemek** | Borçlular ödeyince kasa dolar | Ne zaman olacağı belli değil, kriz anında en pahalı seçenek. |

**Valva'yı yeni yapan beş şey, birlikte:**

1. **Var olan pozisyonları kapatır.** Yeni borç açmaz; Ayşe'nin alacağı ile Burak'ın borcunu birbirinden düşer.
2. **Aracı kasa yok.** Valva kimsenin parasını tutmaz; her şey tek işlemde olur, kontratta para kalmaz (I1 invariantı ile test edildi).
3. **Herkese tek fiyat.** Sıralı emir defteri yerine toplu açık artırma: hızlı davranan ya da botu olan kazanmaz, aynı turdaki herkes aynı fiyatı alır.
4. **Aave'ye dokunmaz.** Aave yönetişim oylaması, yeni modül, izin gerekmez. Bugün Monad'daki Aave V3.7'de çalışır.
5. **Dolar varlıkları ve Monad.** Problemin bugün en somut yaşandığı yer (%90,4 dolu USDC havuzu) için yapıldı.

---

## 5. Jürinin soracağı sorular

**Ayşe neden Valva'yı kullansın?**
Çünkü alternatifi belirsiz süre beklemek ya da alacağını indirimle satmak. Valva'da teklifini kendisi belirler (ör. "en az %99,5 değerinde teminat"), bu sınırın altında asla dolmaz. Teminat olarak syrupUSDC veya USDe alır; bunlar dolar bazlı, faiz getiren varlıklar.

**Ayşe nakit yerine teminat alıyor, bu sorun değil mi?**
Ayşe'nin aldığı syrupUSDC ve USDe dolar bazlı, faiz getiren varlıklardır; elinde tutup getiri kazanmaya devam edebilir. Hangi teminatı ve hangi fiyatı kabul edeceğine kendisi karar verir. Kasa kilitliyken "hiç çıkamamak" yerine değeri korunan bir varlığa anında geçmek demektir. Ayşe'ye giden her zaman varlığın kendisidir, başka bir kasada kilitli bir makbuz değil: teminat kasasında o an nakit yoksa takas cezasız bekler. syrupUSDC'yi USDC'ye çevirmek Maple sırası gerektirebilir; **hemen USDC isteyen Ayşe için [nakit kapısı](#hemen-nakit-lazımsa-nakit-kapısı-valvacash) var**: USDC'si olan bir alıcı alacağını anında satın alır.

**Burak neden kullansın?**
Havuz dolunca borç faizi yükselir, Burak borcunu kapatmak ister. Bugün bunun için teminatını borsada satması gerekir (kayma + ücret). Valva'da teminatı doğrudan Ayşe'ye geçer, borsaya hiç uğramaz.

**Krizde herkes çıkmak ister. Kim kiminle eşleşecek?**
Krizde "herkes" çıkmak istemez; **yatırımcılar** çıkmak ister, **borçlular** ise borcunu kapatmak ister. Valva bu iki grubu eşleştirir ve kriz ikisini aynı anda doğurur:

1. **Aynı olay iki tarafı da yaratır.** Kasa dolunca Aave'nin faiz eğrisi borç faizini sert yükseltir. syrupUSDC/USDe ile kaldıraç yapan borçlu artık zarar eder ve borcunu kapatmak ister, ama nakdi yoktur; tek yolu teminatını borsada zararına satmaktır. Ayşe'nin "çıkmak istiyorum" dediği an, Burak'ın "kapatmak istiyorum" dediği andır. Veri de bunu gösteriyor: Kasım 2026'da Monad Aave USDC havuzunda yatırılan para %50,7, borç %50,4 azaldı; iki taraf birlikte hareket etti.
2. **Dengesizliği fiyat çözer.** Ayşe'ler çok, Burak'lar azsa tur fiyatı düşer (en fazla %95'e kadar). Bu Burak için daha iyi bir anlaşmadır ve daha çok borçluyu çeker; acelesi olmayan Ayşe bekler. Tıpkı bir borsada olduğu gibi.
3. **Kimse daha kötü duruma düşmez.** Eşleşmeyen Ayşe'nin parası cüzdanındadır ve Aave'de normal sırasını beklemeye devam eder. Valva, "bekle ya da %23 zararına sat" seçeneklerinin yanına üçüncü bir kapı ekler.
4. **Borçlu yetmezse ikinci alıcı gelir.** Yol haritasındaki *faiz avcısı*: borcu olmayan syrupUSDC/USDe sahipleri, kriz anındaki yüksek faiz için Ayşe'nin alacağını alır (bkz. [yol haritası](#11-yol-haritası)).

**Fiyat manipüle edilebilir mi?**
Fiyat, Aave'nin kendi fiyat kaynağına (AaveOracle) göre yüzde olarak verilir; syrupUSDC'nin kaynağı Maple'daki iç değeri izler, borsada alım satımla oynatılamaz. Tur fiyatı %95–%105 aralığına sınırlı. Valva, Aave ile **aynı** fiyat kaynağını kullanır: bu kaynak yanlışsa Aave'nin kendi tasfiyeleri de yanlış olur, yani Valva yeni bir fiyat riski eklemez. Ek koruma olarak pazara kurulumda ikinci bir fiyat kaynağı bağlanabilir (`SYRUP_REF_FEED`, `USDE_REF_FEED`): iki kaynak arasında %1'den fazla fark 10 blok sürerse **devre kesici** pazarı bekletir. Fark ilk görüldüğü anda saat başlar; keeper bunu her döngüde `pokeBreaker` ile kaydeder. Demo kurulumunda ikinci kaynak bağlı değildir; devre kesici testte (T15) bir test kaynağıyla doğrulanır.

**Valva paramı tutuyor mu? Kaçarsa?**
Hayır. Teklif verirken para Valva'ya gitmez, cüzdanınızda kalır. Kontrat güncellenemez, yöneticinin parayı çekecek bir fonksiyonu yok. Yöneticinin (ana ağda çoklu imzalı cüzdan) sadece üç yetkisi var: pazar eklemek, **yeni** teklifleri durdurmak ve depozito tutarını ayarlamak. İptal, depozito iadesi ve takas bu yetkilerle durdurulamaz. Nakit kapısının (ValvaCash) hiç yöneticisi yok. Tura girmemiş bir teklif her an iptal edilir; tura girmişse tur bitince iptal edilir, takası (`execute`) herkes çağırabildiği için gerekirse turu kullanıcı kendisi bitirir. Depozito iadesi her zaman açık (I5 invariantı).

**Biri sahte teklif verip turu bozarsa?**
Fiyat hesaplanmadan önce her teklif kontrol edilir (izin, bakiye, borç, süre, teklif yaşı). Geçersiz teklif fiyatı kaydıramaz, depozitosu **karşı taraftaki en iyi fiyatlı geçerli teklife** (yoksa hazineye) verilir. Takas sırasında bir çift bozulursa sadece o çift geri alınır, diğerleri devam eder.

**Bot öne geçip kâr edebilir mi (front-running)?**
Hayır. Turdaki herkes aynı fiyatı alır; sıranın önemi yok. Teklifin tura girmesi için minimum bekleme süresi var. 20 çifte kadar turlarda fiyat bulma ve takas aynı işlemde, arada pencere yok.

**Aave'nin izni veya değişikliği gerekiyor mu?**
Hayır. Valva, Aave'nin herkese açık fonksiyonlarını (`repay`, `withdraw`, aToken `transferFrom`) normal bir kullanıcı gibi kullanır. Morpho'nun anlık borcu da herkese açık ve ücretsiz.

**Neden blokzincir? Neden Monad?**
Alacak, borç ve teminat zaten zincirde, Aave'nin içinde. "Ya hepsi ya hiçbiri" garantisi ancak tek bir zincir işlemiyle verilebilir; merkezi bir aracı önce iki tarafın parasını emanet almak zorunda kalırdı. Problem bugün Monad'daki gerçek Aave havuzunda yaşanıyor ve Monad'ın hızı kriz anında sık turlarla çok sayıda kişiyi saniyeler içinde eşleştirmeyi mümkün kılıyor.

**Gelir modeli ne?**
Takas edilen teminatın **binde 1'i** (%0,1); Ayşe'nin kendi belirlediği alt sınır bu ücret düşüldükten sonra korunur. Bunun %20'si turu çalıştıran keeper'a (turları herkes çalıştırabilir), %80'i hazineye. Token yok. Ayşe için %23 kayba, Burak için borsa kaymasına karşı çok küçük bir maliyet.

**Ölçeklenir mi?**
Pazar başına 50 alış + 50 satış teklifi, her taraf için 50 kişilik bekleme listesi. 20 çifte kadar tur tek işlemde biter; daha büyük turlar `execute(roundId, n)` ile parça parça yürür (keeper 20'şer çift kullanır). 20 çift ~13,5M gaz, işlem başına gaz sınırının altında. TOPLU TUR demosu 50 yatırımcı + 50 borçluyu tek turda eşleştiriyor; borçlular kopyada mümkün olduğunda ana ağdaki **gerçek** Aave borçlularının adresleri, yetmezse sentetik hesaplar. Ana ağ açılışındaki 1.000 USDC teklif sınırı bilinçli olarak düşük bir başlangıçtır; kod değişmeden kurulum parametresiyle yükseltilir.

**Gerçekten çalışıyor mu, yoksa sunum mu?**
Testlerin hepsi o anki **gerçek Monad ana ağ durumunun kopyasında** koşuyor: gerçek Aave Pool, gerçek aToken'lar, gerçek Morpho. Aave veya Morpho için tek bir sahte kontrat yok. Sadece beş uç durum testi (T12, T17, T43, T44, T46), gerçek ağda o an olmayan bir durumu kurmak için tek bir çağrıyı `vm.mockCall` ile değiştirir (teminat transferi başarısız, Aave rezervi durdurulmuş, teminat kasasında nakit yok, fiyat düştü, Morpho'da az USDC var). Devre kesici testi (T15) ikinci fiyat kaynağı olarak bir test kaynağı kullanır. Sonuçlar ve ham çıktılar repoda: [`docs/test-results.md`](docs/test-results.md).

---

## 6. Kanıt: testler ve ölçümler

19 Aralık 2026, canlı Monad ana ağ kopyası (blok ~132.117.000).

| Ne | Sonuç | Kaynak |
|---|---|---|
| Eşleştirme fork testleri (T1–T46 + ek) | **49 / 49 geçti** | [`forge-test-fork.txt`](docs/forge-test-fork.txt) |
| Nakit kapısı fork testleri (C1–C6, C6 fuzz) | **6 / 6 geçti** | [`forge-test-cash.txt`](docs/forge-test-cash.txt) |
| Invariant testleri (I1–I6) | **6 / 6 geçti** · 64 koşu, 2.048 çağrı, 0 revert | [`forge-test-invariant.txt`](docs/forge-test-invariant.txt) |
| Fuzz (49'un içinde): tur fiyatı kimsenin sınırını aşmaz | 256 koşu geçti | `testFuzz_T32` |
| Slither statik analiz | Her uyarı incelendi; yüksek seviye uyarılar bilinçli tasarım veya yanlış alarm, gerçek açık yok | [`docs/slither.md`](docs/slither.md) |
| Ön doğrulama: gerçek Aave ile adım adım takas | Geçti | [`docs/preflight.md`](docs/preflight.md) |
| Gaz: tek çift (fiyat + takas aynı işlemde) | 1.725.894 | [`gas-report.txt`](docs/gas-report.txt) |
| Gaz: 20 çiftlik grup | ~13,5M (toplu tur ölçümü) | [`test-results.md`](docs/test-results.md) |
| Kontrat boyutu | Valva 24.142 B, ValvaCash 3.469 B (24.576 B sınırının altında) | [`sizes.txt`](docs/sizes.txt) |

**Invariant'lar (her durumda doğru kalması gerekenler):**
I1 tur sonunda kontratta para kalmaz (ücret hariç) · I2 kimse kendi sınırından kötü fiyat almaz · I3 teklif miktarından fazla dolmaz · I4 giren = çıkan + ücret · I5 herkes her zaman iptal edip depozitosunu çekebilir · I6 eşleşmeyen kullanıcının bakiyesi değişmez.

**Test edilen senaryolardan bazıları:** tam ve kısmi dolum, çok çiftli tur, fiyatın herkesin sınırında kalması, sahte teklif ve ceza, takas sırasında izni geri çekme, bir çiftin bozulmasının diğerlerini etkilememesi, geri çağrının dışarıdan tetiklenememesi, kendi kendine eşleşme engeli, %100 dolu havuzda takas, devre kesici, Aave rezervi durdurulmuşken tur, bekleme listesi, son geçerlilik zamanı, borçtan büyük teklif, tam tutar kadar izinle kısmi dolumda ceza olmaması (T42), teminat kasasında nakit yokken çiftin cezasız beklemesi (T43), tasfiye edilebilir borçlunun teklifinin cezasız kapanması (T44), aynı bakiyeyle iki pazarda çift teklif verilememesi (T45), Morpho'da az USDC varken takasın parçalarla sürmesi (T46). Nakit kapısı: %100 dolu havuzda anında USDC'ye çıkış, en düşük fiyat koruması, iznini geri çeken alıcının atlanması, ödeme fuzz testi (C1–C6). Tam liste: [`contracts/test/Valva.fork.t.sol`](contracts/test/Valva.fork.t.sol), [`contracts/test/ValvaCash.fork.t.sol`](contracts/test/ValvaCash.fork.t.sol).

## 7. Nasıl denenir

**Tarayıcıdan (en kolay):** **<https://valva.vercel.app>**
1. **RADAR:** Monad Aave USDC havuzunun gerçek durumu, canlı.
2. **Takas ekranı:** Ayşe veya Burak olarak teklif ver, "Turu çalıştır" de, takası gör. Bu ekran **gerçek işlem gönderir**: yayındaki site, Monad ana ağının sürekli çalışan bir kopyasına (anvil, Railway'de barındırılıyor) bağlıdır. Kopyada gerçek Aave V3.7 havuzu, gerçek Morpho ve kurulmuş Valva kontratı vardır; her takas gerçek bir işlem olarak bloğa yazılır. Gerçek para kullanılmaz.

   > **Barındırılan ağ nasıl çalışıyor?** Şartnamedeki plan Tenderly Virtual TestNet'ti. 19 Aralık 2026'da Tenderly'nin ücretsiz planında Virtual TestNet ve API anahtarı kalmadığını ("Contact us for Console") gördük. Yerine aynı işi yapan küçük bir sunucu yazdık: [`hosting/start.mjs`](hosting/start.mjs) açılışta Monad ana ağının kopyasını başlatır, Valva ile ValvaCash'i kurar ([`Deploy.s.sol`](contracts/script/Deploy.s.sol)), demo Ayşe/Burak pozisyonlarını açar ([`setup-positions.ts`](scripts/setup-positions.ts)) ve bir RPC kapısı açar. Herkese açık `/rpc` yalnızca okuma ve imzalı işlem gönderme yöntemlerine izin verir. Kopyayı yöneten yöntemler (bakiye verme, zaman ilerletme) gizli anahtarlı ayrı bir adrestedir ve sadece sitenin sunucu tarafında kullanılır. Dockerfile: [`hosting/Dockerfile`](hosting/Dockerfile). Kontrat mantığı, testler ve takas kodu yereldekiyle aynıdır. Sunucu yeniden başlarsa kopya sıfırdan kurulur (birkaç dakika), kontrat adresleri aynı kalır.
3. **TOPLU TUR:** Monad ana ağ kopyasında kaydedilmiş gerçek bir turun adım adım tekrarı (yayındaki kayıt 10 + 10 kişi: 11 çift, %98,85, 0 ceza; `make toplu-tur` 50 + 50 çalıştırır). Aynı kayıt Eşleştir ve RADAR sayfalarında "kaydedilmiş tur" etiketiyle özetlenir. **ASİSTAN:** pozisyonunu sade Türkçeyle anlatır.

**Kendi bilgisayarında.** Gerekenler: [Foundry](https://getfoundry.sh), Node.js 20+ ve git. **Hiçbir gizli anahtar gerekmez**: herkese açık Monad RPC'si ve anvil'in açık test cüzdanları yeterli.

**A) 1–2 dakikalık kontrol: tek bir gerçek takas**

```bash
git clone --recurse-submodules https://github.com/mertbuzluk/valva && cd valva/contracts
forge test --fork-url https://rpc.monad.xyz --match-test test_T1_singleSwap -vv
```

Bu test gerçek Monad Aave havuzunun o anki kopyasında Ayşe ile Burak'ı eşleştirir ve takası yapar. `[PASS]` görmeniz yeterli.

**B) Tüm testler (~30–35 dakika, herkese açık RPC hızına bağlı)**

```bash
cd contracts && forge test --fork-url https://rpc.monad.xyz -vv
```

**C) Siteyi yerelde açmak (toplam ~8–10 dakika)**

```bash
git clone --recurse-submodules https://github.com/mertbuzluk/valva && cd valva
npm run demo
```

Windows (PowerShell / cmd), macOS ve Linux'ta aynı komut çalışır; `make` gerekmez. Foundry Windows'ta Git Bash ile kurulduysa da sorun olmaz, komut `~/.foundry/bin` klasörünü kendisi bulur. Ekranda 6 adım sırayla görünür: bağımlılıklar (~20 sn) → kontrat derleme (~45 sn) → Monad ana ağının yerel kopyası (~5 sn) → Valva'nın kopyaya kurulması (~5 sn) → demo Ayşe/Burak pozisyonları (**5–6 dk, bu adımda ekran sessizdir, takılmadı**) → site. Ardından <http://localhost:3000/radar> adresini açın. Kapatmak için `Ctrl+C`. Sitede "Turu çalıştır" bir tur için 10 saniye ile 1,5 dakika arası sürebilir.

`make` kullananlar için aynı adımlar: `make demo`.

Diğer komutlar: `make toplu-tur` (50+50 tur), `make keeper`, `make slither`, `npm run find-borrowers`, `npm run tenderly-setup`.

> Not: 19 Aralık 2026 itibarıyla Aave'nin syrupUSDC arz tavanı (75M) ana ağda dolu. Testler ve demo, yeni test borçlusu açabilmek için syrupUSDC, USDe ve USDC arz tavanlarını ve USDC borç tavanını **sadece kopyada** Aave risk yöneticisinin yapacağı şekilde kaldırır (`_liftCaps`). Valva'nın mantığı buna bağlı değil; ana ağdaki gerçek borçlular zaten pozisyonlu.

## 8. Güvenlik

> Demo, Monad ana ağının birebir kopyasında çalışır; gerçek para kullanılmaz. Ana ağ açılışından önce bağımsız güvenlik denetimi planlanmıştır.

| Kural | Neyi önler |
|---|---|
| Takas adımlarının sırası sabit (önce borç ödenir, sonra teminat alınır) | Borç kapanmadan teminatın alınması |
| `transferFrom` sadece defterdeki eşleşmiş teklifin sahibinden, sadece eşleşen miktar kadar | Fazla verilmiş iznin kötüye kullanılması |
| Bakiye farkıyla doğrulama, kontratta para kalmaması | Gizli bakiye birikmesi, muhasebe hatası |
| Geri çağrı sadece Morpho'dan ve tek kullanımlık özetle (TSTORE) | Sahte geri çağrıyla fon çekilmesi |
| Para hareket ettiren bütün dış fonksiyonlarda `nonReentrant`; geri çağrı sadece Morpho'dan, çift takası sadece kontratın kendisinden çağrılabilir | Yeniden giriş saldırısı |
| Fiyattan önce ön kontrol, sahte teklife ceza | Turun sahte tekliflerle bozulması |
| Her çift kendi `try/catch`'inde | Tek hatanın bütün turu düşürmesi |
| Devre kesici (ikinci fiyat kaynağı bağlıysa) + Aave rezerv kontrolü | Bozuk fiyatla ya da durdurulmuş Aave'de takas |
| Kontrat güncellenemez, yönetici para çekemez, hazine `immutable`; yöneticinin yetkisi pazar ekleme, yeni teklifleri durdurma ve depozito ayarıyla sınırlı | Yönetici kaynaklı fon kaybı |
| Pull ödemeler (`withdrawDeposit`, `claimFee`) | Bir kullanıcının turu kilitlemesi |
| Anlık borç, Morpho'daki boş USDC kadar parçalarla alınır; her çift borcu aynı işlemde geri verdiği için aynı USDC çift çift yeniden kullanılır | Morpho'da az USDC varken takasın tamamen durması |
| Ayşe her zaman teminatın **kendisini** alır; teminat kasasında nakit yoksa çift cezasız bekler | Ayşe'nin bir kilitli kasadan çıkıp başka bir kilitli kasaya girmesi |
| Tasfiye edilebilir durumdaki borçlunun teklifi cezasız kapanır | Takas edilemeyen bir teklifin her turda defteri tıkaması |
| Aave'nin birkaç wei'lik yuvarlaması ceza sayılmaz | İzni tam tutar kadar veren dürüst kullanıcının cezalanması |
| Ön kontrol, kullanıcının bakiyesini **bütün açık satış tekliflerinin toplamıyla** karşılaştırır | Aynı 1.000 aUSDC ile iki pazarda iki teklif verip fiyatı şişirmek |
| Arayüz asla sınırsız izin istemez; yapay zeka anahtarı sadece sunucuda | Cüzdan ve anahtar sızıntısı |

**Uç durumlar da düşünüldü:** wash trading kârsızdır (%0,1 ücret ödenir, sadece %20'si keeper'a döner). Herhangi bir sebeple sistem durdurulsa bile fonlar zaten kullanıcıların cüzdanındadır; Valva'da kilitli para yoktur.

## 9. Mimari ve repo haritası

| Katman | Ne yapar | Kod |
|---|---|---|
| **VALVA** | Eşleştirme kontratı: defter, ön kontrol, tek fiyat, anlık borçla takas | [`contracts/src/Valva.sol`](contracts/src/Valva.sol) |
| **NAKİT KAPISI** | aUSDC'yi USDC alıcısına anında satma (ValvaCash) | [`contracts/src/ValvaCash.sol`](contracts/src/ValvaCash.sol) |
| **RADAR** | Monad Aave USDC havuzunun gerçek durumu + Valva defteri ve turları | [`web/app/radar`](web/app/radar/page.tsx) |
| **TOPLU TUR** | 50 yatırımcı + 50 gerçek Aave borçlusu tek turda | [`scripts/toplu-tur.ts`](scripts/toplu-tur.ts), [`web/app/tur`](web/app/tur/page.tsx) |
| **ASİSTAN** | Pozisyonu zincirden okuyup sade Türkçeyle anlatır; rakamları kod hesaplar | [`web/app/api/asistan`](web/app/api/asistan/route.ts) |
| Keeper | Turları çalıştırır (herkes çalıştırabilir) | [`scripts/keeper.ts`](scripts/keeper.ts) |
| Testler | Fork, invariant, fuzz | [`contracts/test`](contracts/test) |
| Raporlar | Test çıktıları, gaz, Slither, ön doğrulama | [`docs`](docs) |

**Tur fiyatı nasıl bulunur?** Ayşe'lerin teklifleri (ücret dahil) ucuzdan pahalıya, Burak'larınki pahalıdan ucuza sıralanır, kesiştikleri yere kadar eşleştirilir. Fiyat, son eşleşen iki teklifin ortası. Herkes kendi sınırına eşit ya da daha iyi fiyat alır.

| Parametre | Demo | Ana ağ ilk açılış |
|---|---|---|
| En küçük teklif | 100 USDC | 10 USDC |
| En büyük teklif | sınırsız | 1.000 USDC |
| Teklif bekleme süresi | 1 blok | 20 blok (birkaç saniye) |
| Depozito | teklif başına 1 MON (+ her 10.000 USDC için 1 MON) | aynı |
| İkinci fiyat kaynağı (devre kesici) | yok | Aave'nin kaynağından bağımsız bir fiyat kaynağı |
| Yönetici ve hazine | kuran cüzdan | çoklu imzalı cüzdan |

Bunlar kurulum parametresi; kod değişmez.

## 10. Adresler

Monad ana ağı (chain 143). Aave adresleri Aave'nin resmi adres defterinden (AaveV3Monad).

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

**Valva kontratı:** demo ağında kurulu (adres sitenin altında yazar); ana ağa henüz kurulmadı.

## 11. Yol haritası

**Ana ağa çıkış (kod değişmez):** bağımsız güvenlik denetimi → `MIN_ORDER=10000000 MAX_ORDER=1000000000 MIN_ORDER_AGE=20 OWNER=<multisig> TREASURY=<multisig> SYRUP_REF_FEED=<kaynak> forge script script/Deploy.s.sol --rpc-url https://rpc.monad.xyz --broadcast --private-key <anahtar>` (~1 MON) → sitede tek ortam değişkeni (`NEXT_PUBLIC_MAINNET_VALVA_ADDRESS`) → sınırlı tutarla aşamalı açılış.

**Sonraki adımlar:**
- **Faiz avcısı:** borcu olmayan syrupUSDC/USDe sahipleri, havuz doluyken yüksek faiz kazanmak için Ayşe'nin alacağını alır. Böylece Ayşe'nin karşısına borçluların yanında ikinci bir alıcı grubu gelir.
- **Yeni pazarlar:** sUSDe teminatı, USDT0 borcu; Aave V4 geldiğinde V4 desteği.

---

**Valva**, Latincede çift kanatlı kapının kanadı demek; İngilizcedeki *valve* (vana) da buradan gelir. Kasa kapalıyken bile açılan bir kapı.

Monad Blitz Kayseri · 19 Aralık 2026
