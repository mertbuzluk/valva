# Ön doğrulama — 19 Aralık 2026 (gerçek Monad mainnet + yerel fork)

Kontrat yazılmadan önce yapıldı: sadece zincir okuma ve fork üzerinde `cast` ile adım adım deneme. Blok: **131.983.029**.

| Kontrol | Sonuç |
|---|---|
| K1 Anvil Monad fork’u | ✅ chain 143, `rpc.monad.xyz` ile çalışıyor |
| K2 Morpho’daki USDC | ✅ 6.752.431 USDC. Tur başına en fazla bu kadar anlık borç alınabilir ve tur içinde tekrar kullanılabilir |
| K4 Rezervler | ✅ USDC, USDe ve syrupUSDC aktif; dondurulmamış, durdurulmamış |
| K6 Teminat nakdi | ✅ syrupUSDC 73,27M (tamamı nakit, ödünç verilemiyor). USDe 95,58M arzın 95,57M’si nakit |
| Aave anlık borç ücreti | %0,05 (5 bps). Morpho’nun ücreti yok |
| K10 TSTORE/TLOAD | ✅ destekleniyor (Valva kilit ve geri çağrı özeti için kullanıyor) |
| K5 + K7 tam takas sırası | ✅ Gerçek Aave kontratlarıyla adım adım (anlık borç yerine hazır USDC ile): Burak 1M syrupUSDC yatırır, eMode 1, 1M USDC borç → Ayşe 200k USDC yatırır → `repay(100k, Burak adına)` → `aSyrup.transferFrom(Burak)` 83.426 syrupUSDC → withdraw Ayşe’ye → `aUSDC.transferFrom(Ayşe)` 100k → withdraw USDC. VALVA’nın USDC’si başladığı gibi 100.000; aToken bakiyesi 0. Burak’ın borcu 1M → 900k, teminatı 916.574. Ayşe 83.426 syrupUSDC aldı |
| T18 makbuz yokken withdraw | ✅ beklendiği gibi reddedildi: `NotEnoughAvailableUserBalance` |
| S3 başkası adına max repay | ✅ beklendiği gibi reddedildi: `NoExplicitAmountToRepayOnBehalf` (kontrat kesin borcu okuyup gönderiyor) |
| T21 borç kapanmadan büyük teminat devri | ✅ beklendiği gibi reddedildi: `HealthFactorLowerThanLiquidationThreshold` |
| K8 gaz (bir çift) | repay ~152k + aTeminat transferFrom ~222k + withdraw ~163k + aUSDC transferFrom ~122k + withdraw ~177k ≈ 840k; döngü ve kontrollerle ~0,9–1M. Tur başına güvenli değer 20 çift |
| K3 Morpho geri çağrısı | Yarışma günü kontrat ile (fork testleri T1, T2, T9) |

Tasarıma işlenen bulgular:

- syrupUSDC ve USDe’nin normal LTV’si 0; teminat sadece eMode’da geçerli (eMode 1 “syrupUSDC”, eMode 2 “USDe/sUSDe”; LTV %90, tasfiye eşiği %92).
- Aave 3.7 bu teminatı otomatik açmaz: `setUserEMode(1)` ve `setUserUseReserveAsCollateral(syrup, true)` çağrılmazsa borç `LtvValidationFailed` ile reddedilir. Bot ve test kurulumunda var.
- Havuz durumu (o gün): USDC 79,38M yatırılmış, 71,77M borç, kullanım %90,4, çekilebilir nakit 7,61M.
