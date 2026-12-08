# データベース実装

スキーマの変更はmigrationで行い、ad-hoc SQLを使わない。
新規・変更するテーブルにはRLSポリシーを定義する。
`anon`・`authenticated` にはアプリが使う権限だけを明示的に付与し、使わない書き込みのポリシー・GRANT・関数のEXECUTEを残さない。
表とシーケンスの権限は既定では付与されない(`ALTER DEFAULT PRIVILEGES`で取り消し済み。`service_role`への表のREFERENCES・TRIGGER・TRUNCATE・MAINTAINも同じ)。
関数のEXECUTEは既定で`PUBLIC`に付与されるため、`PUBLIC`・`anon`から取り消してから必要なロールに付与する。

## スキーマ変更時の操作

| 操作 | コマンド |
| --- | --- |
| migrationの適用 | `pnpm db:reset` |
| 型の再生成 | `pnpm db:types` |
