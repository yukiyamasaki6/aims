# 設計

## 設計方針

約束(型だけの抽象)は、実装が2つ以上ある場合か、IO・時刻・ID・乱数・ブラウザの状態などテストで偽物に替える境界にだけ置く。
受け取って渡すだけの層やファイルを置かない。

## 設計書

| 対象 | 保存先 |
| --- | --- |
| 機能の要求・設計 | `docs/features/` |
| アーキテクチャ | `docs/architecture.md` |
| データモデル | `docs/erd.md` |
| セキュリティ | `docs/security.md` |
| 復旧の手順・仕組み・運用 | `recovery/`(入口は`recovery/README.md`) |
| ロードマップ | `docs/roadmap.md` |

機能の分類、設計書の書式、新機能か既存機能の修正かの基準は `docs/features/README.md` に従う。
