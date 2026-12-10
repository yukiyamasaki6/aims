// 的とプリセットの、端末の写しと取得、プリセットの書き込み。写しの持ち主として、取得とプリセットの書き込みの後の写しの更新を持つ。
// 写しは、最後にオンラインで得た一覧を利用者ごとに端末へ残したもので、取得が終わる前と、取得の失敗・時間切れのときと、オフラインで使う。
// サインアウトでは消さず、別の利用者は名前が違い読めない。退会での消去は、保存の登録表(`storage`)が名前から行う。
// 保存先が使えない・満杯の環境と、この実装以外が書いた壊れた値は、旧い実装と同じく想定外とする(そのとき投げる)。
import {
  type ContentFetcher,
  type FetchResult,
  TIMED_OUT,
  withTimeLimit,
} from "@/action";
import type { Tables } from "@/database-types";
import {
  type DatabaseGateway,
  type DbSchemaOf,
  failureOfResponses,
  type QueryOutcome,
} from "@/server";
import type { IdentityReader } from "@/session";
import type { Clock } from "@/signals";
import {
  type DeviceStorage,
  type ReferenceKind,
  referenceName,
} from "@/storage";
import type { PresetRecord, Presets, TargetFaceOption } from "../rules";
import { orderTargetFaces, presetsOf } from "./order";
import { ROUND_PRESET_SELECT, TARGET_FACE_SELECT } from "./reference-columns";

// 写しの値の形。shapeは取得の列で、取得する列を変えたビルドが、古い形の写しを読まないために持つ。配布済みの端末と同じ形である。
type Stored<T> = { shape: string; data: T };

const SHAPES = {
  presets: ROUND_PRESET_SELECT,
  "target-faces": TARGET_FACE_SELECT,
} as const satisfies Record<ReferenceKind, string>;

// 一覧1つ(的か、プリセット)の、写しの読取りと取得。
export type ReferenceList<T> = {
  // 端末の識別の利用者の写し。無いか、取得の列が今と違えばnull。
  // オフラインではセッションを確かめられないため、記録と同じ基準(端末の識別)で読む。
  saved(): T | null;
  // 取得して、取得に使ったセッションの利用者の写しを、最新で上書きする。取得できないときは、結果をそのまま返す(写しは呼ぶ側が先に見せる)。
  fetch(): Promise<FetchResult<T>>;
  // 写しが書かれたら知らせる。解除する関数を返す。
  watch(listener: () => void): () => void;
};

// 的の一覧。記録の一括の取得が、ラウンドと同じ要求の組で的を得て写しに残すための、問い合わせと受け入れを持つ。
export type TargetFaceList = ReferenceList<TargetFaceOption[]> & {
  // 的の一覧の問い合わせ(写しは書かない)。セッションの確認と時間の上限は、呼ぶ側の取得が持つ。
  query(): Promise<QueryOutcome<TargetFaceOption[]>>;
  // 問い合わせた一覧を並べ、問い合わせに使ったセッションの利用者の写しへ書き、並べた一覧を返す。
  keep(userId: string, faces: readonly TargetFaceOption[]): TargetFaceOption[];
};

// 保存するプリセットの内容。距離は`preset_distances`の行と同じ名前で持つ(保存の関数の距離の配列のキーと同じ)。最上位の引数名は持たない。
export type PresetToSave = {
  name: string;
  format: string;
  bowType: string;
  distances: Pick<
    Tables<"preset_distances">,
    | "position_key"
    | "distance"
    | "total_ends"
    | "arrows_per_end"
    | "target_face_id"
    | "is_marked"
  >[];
};

// プリセットの書き込みの結果。failed：書き込めなかった(届かなかった、サーバーが拒否した、時間の上限を超えた)。
export type PresetWriteResult = "written" | "failed";

export type Reference = {
  targetFaces: TargetFaceList;
  presets: ReferenceList<Presets>;
  // 表示中の構成をプリセットとして保存する。
  savePreset(preset: PresetToSave): Promise<PresetWriteResult>;
  // 確認の後に呼ぶ、個人のプリセットの削除。
  deletePreset(presetId: string): Promise<PresetWriteResult>;
};

type RoundsDatabase = DatabaseGateway<DbSchemaOf<"rounds">>;

function toTargetFaces(rows: unknown): TargetFaceOption[] {
  return rows as TargetFaceOption[];
}

// preset_distances.target_facesは外部キーの多重度(多対1)上つねに単一のオブジェクトだが、
// 生成型は入れ子の結合の多重度を配列として広く推論するため、実体に合わせて写す。
function toPresets(rows: unknown): PresetRecord[] {
  return rows as PresetRecord[];
}

// save_round_as_presetへ渡す引数。外部の引数名はここだけが知る。
function saveArgs(preset: PresetToSave) {
  return {
    p_name: preset.name,
    p_format: preset.format,
    p_bow_type: preset.bowType,
    p_distances: preset.distances,
  };
}

// 写しの読み書きと、書いたときの通知。種類ごとに1つ作る。
function createSnapshot<T>(
  kind: ReferenceKind,
  deps: { storage: Pick<DeviceStorage, "local">; identity: IdentityReader },
) {
  const listeners = new Set<() => void>();
  return {
    read(): T | null {
      const userId = deps.identity.read();
      if (!userId) return null;
      const raw = deps.storage.local(referenceName(kind, userId)).read();
      if (raw === null) return null;
      // 取得する列を変えたビルドが旧いビルドの写しを新しい型として読まないよう、shapeだけ照合する(ほかの項目は読まない)。
      const stored = JSON.parse(raw) as Stored<T>;
      return stored.shape === SHAPES[kind] ? stored.data : null;
    },
    // userIdは、取得を始めたときに問い合わせに使ったセッションの利用者。遅れて届いた結果が、別の利用者の写しへ書かれないようにする。
    // 常に上書きする。取得が逆順に終わったときは、後に終わった取得の内容が残る。
    write(userId: string, data: T): void {
      const stored: Stored<T> = { shape: SHAPES[kind], data };
      deps.storage
        .local(referenceName(kind, userId))
        .write(JSON.stringify(stored));
      for (const listener of listeners) listener();
    },
    watch(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: 写し・取得・書き込みを依存(保存、識別、取得、接続、時計)とともに閉じ込めるファクトリで、内側の関数は個々に上限内である。
export function createReference(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
  content: ContentFetcher;
  database: RoundsDatabase;
  clock: Clock;
}): Reference {
  const { content, database, clock } = deps;
  const faceSnapshot = createSnapshot<TargetFaceOption[]>("target-faces", deps);
  const presetSnapshot = createSnapshot<Presets>("presets", deps);

  async function queryTargetFaces(): Promise<QueryOutcome<TargetFaceOption[]>> {
    const faces = await database.select({
      table: "target_faces",
      columns: TARGET_FACE_SELECT,
      retry: true,
    });
    const failure = failureOfResponses([faces]);
    if (failure) return failure;
    return { status: "ok", data: toTargetFaces(faces.data) };
  }

  // preset_roundsの行の判定は、公式と自分の行だけを見せる。問い合わせの絞りは同じ範囲を明示する。
  async function queryPresets(
    userId: string,
  ): Promise<QueryOutcome<PresetRecord[]>> {
    const presets = await database.select({
      table: "preset_rounds",
      columns: ROUND_PRESET_SELECT,
      filters: [
        { op: "or", expression: `owner_id.is.null,owner_id.eq.${userId}` },
      ],
    });
    const failure = failureOfResponses([presets]);
    if (failure) return failure;
    return { status: "ok", data: toPresets(presets.data) };
  }

  function keepTargetFaces(
    userId: string,
    faces: readonly TargetFaceOption[],
  ): TargetFaceOption[] {
    const ordered = orderTargetFaces(faces);
    faceSnapshot.write(userId, ordered);
    return ordered;
  }

  async function fetchTargetFaces(): Promise<FetchResult<TargetFaceOption[]>> {
    const result = await content.fetchContent(() => queryTargetFaces());
    if (result.status !== "ok") return result;
    return { status: "ok", data: keepTargetFaces(result.userId, result.data) };
  }

  // 個人(owner_idが自分)と公式(owner_idがnull)を1回で得る。
  async function fetchPresets(): Promise<FetchResult<Presets>> {
    const result = await content.fetchContent((session) =>
      queryPresets(session.userId),
    );
    if (result.status !== "ok") return result;
    const data = presetsOf(result.data);
    presetSnapshot.write(result.userId, data);
    return { status: "ok", data };
  }

  // 書き込みに成功したら、プリセットを背景で取り直す(画面を離れていても行う。結果は使わない)。
  async function refreshAfter(
    writing: Promise<PresetWriteResult>,
  ): Promise<PresetWriteResult> {
    const result = await writing;
    if (result === "written") void fetchPresets();
    return result;
  }

  // 書き込みの結果を取得と同じ上限(FETCH_TIMEOUT_MS)で打ち切り、超えたら失敗にする。打ち切った後に書き込みが成立したときも、取り直しは行う。
  async function write(
    writing: Promise<PresetWriteResult>,
  ): Promise<PresetWriteResult> {
    const outcome = await withTimeLimit(clock, refreshAfter(writing));
    return outcome === TIMED_OUT ? "failed" : outcome;
  }

  // 保存は、プリセットの作成と距離の複製を、サーバーの関数(save_round_as_preset)の中で1つのトランザクションとして行う。距離の追加が失敗しても、距離を持たない空のプリセットは残らない。
  // 通信の失敗は、接続のライブラリが例外でなく状態0とエラーで返すため、エラーの有無だけで判定する。接続を得られない設定の誤り(環境変数の欠落)のときだけ投げる(想定外)。
  async function sendSave(preset: PresetToSave): Promise<PresetWriteResult> {
    const response = await database.rpc(
      "save_round_as_preset",
      saveArgs(preset),
    );
    return response.error ? "failed" : "written";
  }

  // preset_roundsの削除の行の判定が認可を担い、preset_distancesは外部キーのCASCADEで消える。行の判定で消せない行は、エラーにならずwrittenになる。
  async function sendDelete(presetId: string): Promise<PresetWriteResult> {
    const response = await database.delete({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: presetId }],
    });
    return response.error ? "failed" : "written";
  }

  return {
    targetFaces: {
      saved: faceSnapshot.read,
      fetch: fetchTargetFaces,
      watch: faceSnapshot.watch,
      query: queryTargetFaces,
      keep: keepTargetFaces,
    },
    presets: {
      saved: presetSnapshot.read,
      fetch: fetchPresets,
      watch: presetSnapshot.watch,
    },
    savePreset: (preset) => write(sendSave(preset)),
    deletePreset: (presetId) => write(sendDelete(presetId)),
  };
}
