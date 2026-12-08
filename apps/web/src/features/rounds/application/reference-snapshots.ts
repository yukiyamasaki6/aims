export type ReferenceKind = "target-faces" | "presets";

// 参照データ(的、プリセット)の端末への保存。保存先が使えない・満杯の環境は想定外で、そのとき投げる。`update`は渡された関数が投げたとき投げる(呼び手は純粋な`withoutPreset`だけ)。
// 保存は常に上書きする。取得が逆順に終わったときは、後に終わった取得の内容が残る。
export type ReferenceSnapshots = {
  load<T>(kind: ReferenceKind): T | null;
  save<T>(kind: ReferenceKind, userId: string, data: T): void;
  // 保存済みがあるときだけ書き換える。
  update<T>(kind: ReferenceKind, update: (data: T) => T): void;
};
