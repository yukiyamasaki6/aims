// 削除の記録のWorker(recovery/mechanism.md)の本体。
// delete_accountが削除と同じトランザクションで送る要求から、2つの記録をR2へ置く。読み出しと削除の口は持たない。
// - 法定記録(docs/features/account/legal/design.md): メールアドレス、登録日時、削除日時を、法定記録専用のageの公開鍵で暗号化し、provision-records/<利用者ID>/<削除日時>.ageへ置く。
// - 削除の記録: 利用者IDをdeletions/<利用者ID>へ置く。
// R2のバケットは約束(DeletionLogBucket)で受け、テストでは代役に差し替える。
import { Encrypter } from "age-encryption";

// R2のバケットのうち、この本体が使う部分。R2Bucketのhead・putと同じ形。
export type DeletionLogBucket = {
  head(key: string): Promise<unknown>;
  put(key: string, value: string | Uint8Array): Promise<unknown>;
};

export type AccountDeletionRecordDependencies = {
  bucket: DeletionLogBucket;
  // delete_accountと共有する鍵。Vaultのaccount_deletion_log_keyと同じ値。
  authKey: string | undefined;
  // 法定記録専用のageの公開鍵(wrangler.tomlのageRecipient)。バックアップの鍵とは別の組。
  ageRecipient: string | undefined;
  now: () => Date;
};

type DeletionRequest = {
  userId: string;
  email: string;
  createdAt: string;
};

const DELETIONS_PREFIX = "deletions/";
const PROVISION_RECORDS_PREFIX = "provision-records/";
const RECORD_PATH = "/";
const USER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL_MAX_LENGTH = 320;
// jsonb_build_objectがtimestamptzから出す形(例: 2026-12-07T03:04:05.123456+00:00)。
// Dateの解釈は仕様上ミリ秒までの形しか保証しないため、形の照合で検査する。
const CREATED_AT_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const REQUEST_FIELDS = "created_at,email,user_id";

// 成功は2xx、それ以外は失敗で、delete_accountは2xx以外で削除を取り消す。
export async function recordAccountDeletion(
  request: Request,
  dependencies: AccountDeletionRecordDependencies,
): Promise<Response> {
  const { bucket, authKey, ageRecipient, now } = dependencies;
  if (!authKey || !ageRecipient) {
    return new Response(null, { status: 500 });
  }
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  // 受け付けるのは根(VaultのWorkerのURL)だけ。他のパスに口を持たない。
  if (new URL(request.url).pathname !== RECORD_PATH) {
    return new Response(null, { status: 404 });
  }
  if (!isAuthorized(request.headers.get("Authorization"), authKey)) {
    return new Response(null, { status: 401 });
  }
  const deletion = await readDeletionRequest(request);
  if (deletion === undefined) {
    return new Response(null, { status: 400 });
  }

  const deletedAt = now().toISOString();
  // 法定記録を先に置き、削除の記録だけがあって法定記録が無い状態を作らない。
  if (!(await putProvisionRecord(bucket, ageRecipient, deletion, deletedAt))) {
    return new Response(null, { status: 502 });
  }
  return putDeletionRecord(bucket, deletion.userId, deletedAt);
}

// キーに削除日時を含め、取り消された試行の記録がロックで消せず残っても、成功した試行の記録を別に置けるようにする。
async function putProvisionRecord(
  bucket: DeletionLogBucket,
  ageRecipient: string,
  deletion: DeletionRequest,
  deletedAt: string,
): Promise<boolean> {
  const plaintext = JSON.stringify({
    email: deletion.email,
    created_at: deletion.createdAt,
    deleted_at: deletedAt,
  });
  try {
    const encrypter = new Encrypter();
    encrypter.addRecipient(ageRecipient);
    const ciphertext = await encrypter.encrypt(plaintext);
    await bucket.put(
      `${PROVISION_RECORDS_PREFIX}${deletion.userId}/${deletedAt}.age`,
      ciphertext,
    );
    return true;
  } catch {
    return false;
  }
}

async function putDeletionRecord(
  bucket: DeletionLogBucket,
  userId: string,
  recordedAt: string,
): Promise<Response> {
  const objectKey = `${DELETIONS_PREFIX}${userId}`;
  try {
    // 既にあれば成功にする。バケットロックで上書きできないため。
    if (await bucket.head(objectKey)) {
      return new Response(null, { status: 200 });
    }
    const record = { user_id: userId, recorded_at: recordedAt };
    await bucket.put(objectKey, JSON.stringify(record));
    return new Response(null, { status: 201 });
  } catch {
    return (await existsAfterFailure(bucket, objectKey))
      ? new Response(null, { status: 200 })
      : new Response(null, { status: 502 });
  }
}

// 同じ利用者の同時の記録で、先に置かれた後の上書きが拒否されたときは成功にする。
async function existsAfterFailure(
  bucket: DeletionLogBucket,
  objectKey: string,
): Promise<boolean> {
  try {
    return Boolean(await bucket.head(objectKey));
  } catch {
    return false;
  }
}

function isAuthorized(header: string | null, authKey: string): boolean {
  const prefix = "Bearer ";
  if (header === null || !header.startsWith(prefix)) {
    return false;
  }
  return equalsInConstantTime(header.slice(prefix.length), authKey);
}

// 鍵の比較にかかる時間から、一致した長さを推測させないため。
function equalsInConstantTime(actual: string, expected: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(actual);
  const b = encoder.encode(expected);
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a[index] ^ b[index];
  }
  return difference === 0;
}

// 本文は利用者ID、メールアドレス、登録日時の3項目だけを持つ。項目が多くても少なくても受け付けない。
async function readDeletionRequest(
  request: Request,
): Promise<DeletionRequest | undefined> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return undefined;
  }
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).sort().join(",") !== REQUEST_FIELDS
  ) {
    return undefined;
  }
  const fields: Record<string, unknown> = { ...body };
  const { user_id: userId, email, created_at: createdAt } = fields;
  if (
    typeof userId !== "string" ||
    !USER_ID_PATTERN.test(userId) ||
    !isEmail(email) ||
    typeof createdAt !== "string" ||
    !CREATED_AT_PATTERN.test(createdAt)
  ) {
    return undefined;
  }
  return { userId, email, createdAt };
}

function isEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.includes("@") &&
    value.length <= EMAIL_MAX_LENGTH
  );
}
