// 的とプリセットの、端末の写しと取得、プリセットの書き込み。写しの持ち主として、取得とプリセットの書き込みの後の写しの更新を持つ。
// 写しは、最後にオンラインで得た一覧を利用者ごとに端末へ残したもので、取得が終わる前と、取得の失敗・時間切れのときと、オフラインで使う。
// サインアウトでは消さず、別の利用者は名前が違い読めない。退会での消去は、保存の登録表(`storage`)が名前から行う。
// 保存先が使えない・満杯の環境は、想定外とする(そのとき投げる)。読めない写しは、無いものとして消す。
import {
  type ContentFetcher,
  type FetchResult,
  type WhenOnline,
  whenOnlineOf,
} from "@/action";
import type { Tables } from "@/database-types";
import {
  type DatabaseGateway,
  type DbResponse,
  type DbSchemaOf,
  failureOfResponses,
  type QueryOutcome,
} from "@/server";
import type { IdentityReader } from "@/session";
import type { Connectivity } from "@/signals";
import {
  type DeviceStorage,
  type ReferenceKind,
  referenceName,
  type ValueShapeHistory,
  versionedValueOf,
} from "@/storage";
import type { PresetRecord, Presets, TargetFaceOption } from "../rules";
import { orderTargetFaces, presetsOf } from "./order";
import { ROUND_PRESET_SELECT, TARGET_FACE_SELECT } from "./reference-columns";

// 写しの版1の形(配布済みの端末と同じ形)。shapeは版1を配布した時点の取得の列の一覧で、それと一致する値だけを版1として読む。
// 一覧は凍結した値で、取得の列(`reference-columns.ts`)を変えても変えない。版1を書くときも、この一覧を書く。
type FirstStored = { shape: string; data: unknown };

const FIRST_SHAPES = {
  presets:
    "id, name, format, bow_type, owner_id, created_at, preset_distances(id, position_key, distance, is_marked, total_ends, arrows_per_end, target_face_id, target_faces(size, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))))",
  "target-faces":
    "id, placement, size, format, bow_type, target_face_spots(center_x, center_y, target_face_rings(radius, color, line_color, z_index, score_str, score_int))",
} as const satisfies Record<ReferenceKind, string>;

// 写しの形の版の規則の表。種類ごとに1つで、利用者IDによらず同じ表を使う。形を変えたら段を足す。
function snapshotHistory<T>(kind: ReferenceKind): ValueShapeHistory<T> {
  return {
    floor: 1,
    steps: [],
    readFirst(raw) {
      const stored = JSON.parse(raw) as FirstStored;
      if (stored.shape !== FIRST_SHAPES[kind])
        throw new Error("取得の列の一覧が版1と違う");
      return stored.data;
    },
    writeFirst: (data) =>
      JSON.stringify({ shape: FIRST_SHAPES[kind], data } satisfies FirstStored),
  };
}

// 一覧1つ(的か、プリセット)の、写しの読取りと取得。
type ReferenceList<T> = {
  // 端末の識別の利用者の写し。無いか、読めなければnull。
  // オフラインではセッションを確かめられないため、記録と同じ基準(端末の識別)で読む。
  saved(): T | null;
  // 取得して、取得に使ったセッションの利用者の写しを、最新で上書きする。取得できないときは、結果をそのまま返す(写しは呼ぶ側が先に見せる)。
  fetch(): Promise<FetchResult<T>>;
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

// プリセットの書き込みの結果。通信が要るほかの操作と同じく、オフラインでは送らずofflineを、
// サインインしていない・届かなかった・サーバーが拒否した・時間の上限を超えたときはerrorを返し、不明を成功にしない。
export type PresetWriteResult = FetchResult<null>;

export type Reference = {
  targetFaces: ReferenceList<TargetFaceOption[]> & {
    // 写しが書かれたら知らせる(記録の持ち主が表示を導き直す)。解除する関数を返す。
    watch(listener: () => void): () => void;
  };
  presets: ReferenceList<Presets>;
  // 取得が通信できなかったときの、取り直しの合図。
  whenOnline: WhenOnline;
  // 表示中の構成をプリセットとして保存する。
  savePreset(preset: PresetToSave): Promise<PresetWriteResult>;
  // 確認の後に呼ぶ、個人のプリセットの削除。
  deletePreset(presetId: string): Promise<PresetWriteResult>;
};

type RoundsDatabase = DatabaseGateway<DbSchemaOf<"rounds">>;

// 写しの読み書きと、書いたときの通知(的の写しだけが使う)。種類ごとに1つ作る。
function createSnapshot<T>(
  kind: ReferenceKind,
  deps: { storage: Pick<DeviceStorage, "local">; identity: IdentityReader },
) {
  const listeners = new Set<() => void>();
  const history = snapshotHistory<T>(kind);
  const snapshotOf = (userId: string) =>
    versionedValueOf<T>(
      deps.storage.local(referenceName(kind, userId)),
      history,
    );
  return {
    read(): T | null {
      const userId = deps.identity.read();
      return userId ? snapshotOf(userId).read() : null;
    },
    // userIdは、取得を始めたときに問い合わせに使ったセッションの利用者。遅れて届いた結果が、別の利用者の写しへ書かれないようにする。
    // 常に上書きする。取得が逆順に終わったときは、後に終わった取得の内容が残る。
    write(userId: string, data: T): void {
      snapshotOf(userId).write(data);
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

export function createReference(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
  content: ContentFetcher;
  database: RoundsDatabase;
  connectivity: Connectivity;
}): Reference {
  const { content, database } = deps;
  const faceSnapshot = createSnapshot<TargetFaceOption[]>("target-faces", deps);
  const presetSnapshot = createSnapshot<Presets>("presets", deps);

  async function queryTargetFaces(): Promise<QueryOutcome<TargetFaceOption[]>> {
    const faces = await database.select({
      table: "target_faces",
      columns: TARGET_FACE_SELECT,
    });
    const failure = failureOfResponses([faces]);
    if (failure) return failure;
    return { status: "ok", data: faces.data as TargetFaceOption[] };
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
    // preset_distances.target_facesは外部キーの多重度(多対1)上つねに単一のオブジェクトだが、
    // 生成型は入れ子の結合の多重度を配列として広く推論するため、実体に合わせて写す。
    return { status: "ok", data: presets.data as PresetRecord[] };
  }

  async function fetchTargetFaces(): Promise<FetchResult<TargetFaceOption[]>> {
    const result = await content.fetchContent(() => queryTargetFaces());
    if (result.status !== "ok") return result;
    const ordered = orderTargetFaces(result.data);
    faceSnapshot.write(result.userId, ordered);
    return { status: "ok", data: ordered };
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

  // 書き込みを、通信が要る操作の手続き(オフラインでは送らない、サインインの確認、時間の上限)で送る。
  // 書き込みが成功したら、プリセットを背景で取り直す(画面を離れていても、時間の上限を超えた後に成功したときも行う。結果は使わない)。
  // 時間の上限を超えた後の成功でも取り直すので、保存したプリセットは、次にオフラインで開始画面を出したときにも出る。
  async function write(
    send: () => Promise<DbResponse>,
  ): Promise<PresetWriteResult> {
    const result = await content.fetchContent(async () => {
      const response = await send();
      const failure = failureOfResponses([response]);
      if (failure) return failure;
      void fetchPresets();
      return { status: "ok", data: null };
    });
    return result.status === "ok" ? { status: "ok", data: null } : result;
  }

  // 保存は、プリセットの作成と距離の複製を、サーバーの関数(save_round_as_preset)の中で1つのトランザクションとして行う。距離の追加が失敗しても、距離を持たない空のプリセットは残らない。
  const sendSave = (preset: PresetToSave) =>
    database.rpc("save_round_as_preset", {
      p_name: preset.name,
      p_format: preset.format,
      p_bow_type: preset.bowType,
      p_distances: preset.distances,
    });

  // preset_roundsの削除の行の判定が認可を担い、preset_distancesは外部キーのCASCADEで消える。行の判定で消せない行は、エラーにならず成功になる。
  const sendDelete = (presetId: string) =>
    database.delete({
      table: "preset_rounds",
      filters: [{ op: "eq", column: "id", value: presetId }],
    });

  return {
    targetFaces: {
      saved: faceSnapshot.read,
      fetch: fetchTargetFaces,
      watch: faceSnapshot.watch,
    },
    presets: {
      saved: presetSnapshot.read,
      fetch: fetchPresets,
    },
    whenOnline: whenOnlineOf(deps.connectivity),
    savePreset: (preset) => write(() => sendSave(preset)),
    deletePreset: (presetId) => write(() => sendDelete(presetId)),
  };
}
