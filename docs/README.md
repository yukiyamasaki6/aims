# Docs

システムの要求、設計および変更時の判断に必要な情報を管理する。

## 文書体系

| 場所 | 内容 |
| --- | --- |
| `architecture.md` | システム共通の構造と規則 |
| `erd.md` | データモデル |
| `security.md` | セキュリティ方針と残余リスク |
| `roadmap.md` | 開発の方向性 |
| `features/` | 機能ごとの要求と設計 |
| `../recovery/` | 障害からの復旧に関する設計と運用 |

## 機能文書

機能は独立した目的と、その目的を実現するための要求で分ける。
画面、ファイル、実装の変更単位だけを理由に機能を分けない。

機能の文書は `features/<対象>/<機能>/` に置き、複数の機能が共有する内容は `features/<対象>/` に置く。

### requirements.md

実装の正しさを判断するための正本とする。

- 機能が存在する目的
- 実現・維持すべき振る舞いと制約
- 明示する必要がある対象外の範囲

同じ規則から導かれる振る舞いは、その規則に集約する。
実現方法と具体的な検証方法は記述しない。
現在の実装の振る舞いを、それだけを根拠に要求としない。

### design.md

現在の設計を理解し、適切な変更を判断するための文書とする。

- 構成要素の責務、境界、関係
- 処理とデータの流れ
- 維持すべき契約
- 設計判断の理由と見直す条件
- 現在の制約

実装から容易かつ正確に把握できる情報は、理解や変更判断に必要な場合を除いて記述しない。

## 文書の管理

同じ情報は原則として一か所で管理する。
具体的な実現方法は実装コードに、具体的な検証方法はテストコードに委ねる。

要求や設計の変更によって意味が変わる文書は、同じ変更単位で更新する。
文書の整理では、維持すべき要求と設計意図を失わない。

## 機能一覧

| 対象 | 機能 | ユーザーの目的 | roadmap.mdの機能 |
| --- | --- | --- | --- |
| app | [introduction](features/app/introduction/requirements.md) | 機能紹介と利用開始 | 最小限の紹介画面、機能紹介 |
| app | [navigation](features/app/navigation/requirements.md) | 画面間の移動と設定 | 基本テーマ、ユーザー設定 |
| app | [offline-pwa](features/app/offline-pwa/requirements.md) | インストールとオフライン利用 | PWA・オフライン点数記録 |
| app | [notice](features/app/notice/requirements.md) | 運営からのお知らせ | — |
| auth | [session](features/auth/session/requirements.md) | 登録・サインイン・サインアウト | メールOTP認証、Google認証 |
| auth | [credentials](features/auth/credentials/requirements.md) | 認証手段の変更 | メール変更、Google認証 |
| auth | [delete-account](features/auth/delete-account/requirements.md) | アカウントと記録の削除 | アカウント削除 |
| rounds | [lifecycle](features/rounds/lifecycle/requirements.md) | 開始・再開・完了・削除 | ラウンド・種目管理、点数一覧・ラウンド詳細 |
| rounds | [setup](features/rounds/setup/requirements.md) | ラウンド属性・距離構成の編集 | 基本属性入力、的（ターゲット）管理、ラウンド・種目管理 |
| rounds | [preset](features/rounds/preset/requirements.md) | 構成の保存と再利用 | ラウンド・種目管理 |
| rounds | [scorecard](features/rounds/scorecard/requirements.md) | 矢の記録・修正・射手・集計 | 素点テンキー入力、誤入力修正・差し替え、点数一覧・ラウンド詳細 |
| rounds | [history](features/rounds/history/requirements.md) | 完了したラウンドの検索・比較 | 点数一覧・ラウンド詳細 |
| rounds | [export](features/rounds/export/requirements.md) | 記録の外部利用 | CSV/PDFエクスポート |
| rounds | [sharing](features/rounds/sharing/requirements.md) | 共同所有・射手の番号の割り当て・閲覧権限 | チームコンテキスト・共有一覧 |
| rounds | [sync](features/rounds/sync/requirements.md) | 記録の保存・同期・復旧 | RDBMS・データ基盤 |
| teams | [membership](features/teams/membership/requirements.md) | チームの作成・加入・管理 | チーム管理・権限、招待コード |

## 画面遷移図

実線：ユーザー操作による遷移
破線：認証状態による自動リダイレクト（入口のガードと、表示中のセッション喪失の検知）
設定パネルは、`(main)`の画面の上に重ねるパネルで、URLのハッシュ（`#settings/…`）で表す。閉じると、開く前の画面に戻る。

```mermaid
flowchart TD
    Landing["/<br/>紹介画面"]
    Logo(("AIMSロゴ<br/>（認証画面のフォーム前、オフライン画面の左上）"))

    subgraph auth ["(auth)"]
        SignIn["/signin<br/>サインイン画面"]
    end

    subgraph main ["(main)"]
        LeftPanel(("レフトパネル<br/>（全画面に常設）"))
        Settings["#settings/…<br/>設定パネル<br/>（ホーム・点数一覧・ラウンドの開始画面・詳細・チームの上に重ねる）"]
        subgraph rounds ["rounds"]
            Rounds["/rounds<br/>ホーム"]
            History["/rounds/history<br/>点数一覧"]
            RoundsNew["/rounds/new<br/>ラウンドの開始画面"]
            RoundDetail["/rounds/[id]<br/>ラウンド入力・閲覧"]
        end
        Teams["/teams<br/>チームの一覧"]
        TeamNew["/teams/new<br/>チームの追加"]
        TeamDetail["/teams/[id]<br/>チームの画面"]
    end

    %% 認証状態による自動リダイレクト
    SignIn -.->|認証済み| Rounds
    main -.->|未認証・セッション喪失| SignIn

    %% ユーザー操作による遷移
    Logo -->|クリック| Landing
    Landing -->|「記録を始める」（未認証）| SignIn
    Landing -->|「記録を始める」（認証済み）| Rounds
    SignIn -->|サインイン成功（Googleでの認証を含む）| Rounds
    Rounds -->|ラウンドの開始ボタン（右下）| RoundsNew
    Rounds -->|入力中のカードクリック| RoundDetail
    History -->|ラウンドカードクリック（from=history）| RoundDetail
    RoundsNew -->|「戻る」リンク| Rounds
    RoundsNew -->|開始の実行ボタン| RoundDetail
    RoundDetail -->|入力を完了する| Rounds
    RoundDetail -->|「戻る」リンク（遷移元によりホームまたは点数一覧）| Rounds
    RoundDetail -->|「戻る」リンク（点数一覧から開いたとき）| History
    RoundDetail -->|ラウンド削除成功（遷移元）| Rounds
    RoundDetail -->|ラウンド削除成功（点数一覧から開いたとき）| History
    LeftPanel -->|AIMSロゴ| Landing
    LeftPanel -->|ラウンドの開始ボタン| RoundsNew
    LeftPanel -->|「ホーム」項目| Rounds
    LeftPanel -->|「点数一覧」項目| History
    LeftPanel -->|「チーム」項目| Teams
    Teams -->|チームの行| TeamDetail
    Teams -->|「チームに参加」| TeamNew
    TeamNew -->|「戻る」リンク| Teams
    TeamNew -->|加入・作成の成功| TeamDetail
    TeamDetail -->|「戻る」リンク、脱退・削除の成功| Teams
    LeftPanel -->|「設定」項目| Settings
    Settings -->|サインアウト成功| SignIn
    Settings -->|アカウント削除成功| SignIn
```
