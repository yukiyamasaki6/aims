# 実装

## コードの品質

lintの規約(識別子の命名)と例外の付け方は `CONTRIBUTING.md` の「Development & Testing」に従う。
関数と部品は、行数ではなく、知識のまとまりと分ける価値で分ける(`docs/architecture.md` の6節)。
構造の規則(`docs/architecture.md` の2節)の例外は原則として足さず、構造を直す。
`any` を使わない。

## 命名

snake_caseのプロパティはDBや外部APIが決めた名前を写す場合に限り、アプリだけで使う名前はcamelCaseにする。
