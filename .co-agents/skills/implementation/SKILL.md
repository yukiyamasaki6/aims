# 実装

## コードの品質

lintの規約(複雑さ、関数の長さ、識別子の命名)と例外の付け方は `CONTRIBUTING.md` の「Development & Testing」に従う。
規約の数値を下げるためだけの分割(意味のない小関数、描画用の関数への移動、条件を名前に隠すだけの変更)は行わない。
依存の向き・importの規則(`docs/architecture.md` のR1〜R4)の例外は原則として足さず、構造を直す。
`any` を使わない。

## 命名

snake_caseのプロパティはDBや外部APIが決めた名前を写す場合に限り、アプリだけで使う名前はcamelCaseにする。
