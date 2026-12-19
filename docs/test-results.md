# Test sonuçları

Bu dosya `forge test` çıktısıyla güncellenir (gerçek Monad ana ağ durumuna karşı fork).

```bash
cd contracts
MONAD_RPC=https://rpc.monad.xyz forge test -vv
forge test --match-contract ValvaForkTest --gas-report
```

_Sonuçlar ilk tam koşudan sonra buraya eklenecek._
