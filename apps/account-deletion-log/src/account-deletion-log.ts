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
  ageRecipient: string;
  now: () => Date;
};

type DeletionRequest = {
  userId: string;
  email: string;
  createdAt: string;
};

const DELETIONS_PREFIX = "deletions/";
const PROVISION_RECORDS_PREFIX = "provision-records/";

// 成功は2xx、それ以外は失敗で、delete_accountは2xx以外で削除を取り消す。
export async function recordAccountDeletion(
  request: Request,
  dependencies: AccountDeletionRecordDependencies,
): Promise<Response> {
  const { bucket, authKey, ageRecipient, now } = dependencies;
  // 鍵が設定されていなければ、どの要求も受け付けない。
  if (!authKey) {
    return new Response(null, { status: 500 });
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
    return new Response(null, { status: 502 });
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

// 本文は利用者ID、メールアドレス、登録日時の3項目を文字列で持つ。値はdelete_accountがDBの型から作るため、形は検査しない。
async function readDeletionRequest(
  request: Request,
): Promise<DeletionRequest | undefined> {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const fields: Record<string, unknown> = { ...body };
  const { user_id: userId, email, created_at: createdAt } = fields;
  if (
    typeof userId !== "string" ||
    typeof email !== "string" ||
    typeof createdAt !== "string"
  ) {
    return undefined;
  }
  return { userId, email, createdAt };
}
