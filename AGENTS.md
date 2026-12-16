# Agent Guidelines

## 共通ルール

- **使用言語：** 常にユーザーがプロンプトで使用している言語で回答する。
- **機密情報：** `service_role` を含む本番の秘密情報を扱わない。
- **アジャイル：** 完璧さよりも段階的な前進を優先する。前提がずれたまま完璧なコードを書いても意味はない。
- **開発サーバー：** `pnpm dev`（Strict Mode）は提供せず、画面の動作はビルドを含む`pnpm preview`（port 3000）で確かめる。Strict Modeの二重実行での動作は保証しない。
- **リエンジニアリング：** 開発を通して得られた知見に基づき、必要に応じてガイドラインを更新する。

## 開発ワークフロー

- 開発は原則として、設計 → Issue起票（必要な場合）→ テスト/実装 ↔ 統合 ↔ レビュー → PR作成の流れで進める。
- コードの構造の方針は `docs/architecture.md` に従う。
- テストと実装は、合意済みの設計を共通の基準とする独立した責務として扱う。
- mainへのマージが本番への公開になる。まだ公開しない変更はmainに入れない。

## スキル

作業に応じて該当するスキルを参照する。

| スキル | 用途 |
| --- | --- |
| [design](.co-agents/skills/design/SKILL.md) | 設計 |
| [implementation](.co-agents/skills/implementation/SKILL.md) | コード実装（全コード共通） |
| [frontend-implementation](.co-agents/skills/frontend-implementation/SKILL.md) | フロントエンド実装（`apps/web`） |
| [database-implementation](.co-agents/skills/database-implementation/SKILL.md) | データベース実装 |
| [testing](.co-agents/skills/testing/SKILL.md) | テスト（全層共通） |
| [frontend-testing](.co-agents/skills/frontend-testing/SKILL.md) | 単体・コンポーネントテスト（Vitest） |
| [database-testing](.co-agents/skills/database-testing/SKILL.md) | データベーステスト |
| [e2e-testing](.co-agents/skills/e2e-testing/SKILL.md) | E2Eテスト |
| [device-verification](.co-agents/skills/device-verification/SKILL.md) | 実機確認(自動テストで保証できない性質) |
| [integration](.co-agents/skills/integration/SKILL.md) | 統合・検証 |
| [review](.co-agents/skills/review/SKILL.md) | レビュー |
| [issue](.co-agents/skills/issue/SKILL.md) | Issue管理 |
| [pull-request](.co-agents/skills/pull-request/SKILL.md) | PR管理 |
