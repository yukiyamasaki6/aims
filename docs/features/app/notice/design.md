# notice 設計

## 概要

全ての画面で、配信する静的な文書`/notice.json`(`apps/web/public/notice.json`)を読み、告知があれば画面の上部に出す。
告知はDBと認証を使わず、運営者が文書の変更をmainへ入れて出し、取り下げる。

## 構成とデータの流れ

パスは`apps/web/src/`からの相対である。

| ファイル | 層 | 内容 |
| :--- | :--- | :--- |
| `features/notice/domain/notice.ts` | domain | 文書の形を確かめ、表示する告知(本文、出した日時)に変える`noticeOf`。形が違えば告知なし |
| `features/notice/application/notice-source.ts` | application | 告知を読む約束`NoticeSource`(型だけ)。失敗は告知なし |
| `features/notice/infrastructure/fetch-notice-source.ts` | infrastructure | 文書をキャッシュを使わずに読む |
| `features/notice/ui/notice-banner.tsx` | ui | 起動、画面が見える状態、通信の復帰、画面が見えている間の5分ごとに読み直し、告知を画面の上に出す。オフラインになったら隠す。日時は日本時間で出す |
| `app/root-client-entry.tsx` | 入口 | 約束の実装を生成し、全ての画面を`NoticeBanner`で包む |

文書の形は次のとおりである。
告知を出さないときは`{"notice": null}`とする。

```json
{
  "notice": {
    "body": "本文。改行はそのまま表示する。",
    "publishedAt": "2026-01-01T09:00:00+09:00"
  }
}
```

## 設計判断

| 判断 | 理由 | 見直す条件 |
| :--- | :--- | :--- |
| 告知を配信する静的な文書にする | DBと認証が止まったときと消えたときにも出すため。DBの表は同じ理由で採らない。環境変数に埋める方式は、端末がキャッシュした版に届かず、配信の設定の変更が要るため採らない | 配信を止めても告知する要求が出たとき |
| 文書をService Workerのプリキャッシュに入れない(`serwist.config.mjs`) | 入れると、次の版の有効化まで古い内容を返すため | オフラインで告知を出す要求が出たとき |

## 制約と未対応

- 文書の反映は、mainへの変更が配信されるまで遅れる。
- 配信(Vercel)が止まっている間は、告知を出せない。
