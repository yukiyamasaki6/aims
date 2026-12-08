import {
  Decrypter,
  generateX25519Identity,
  identityToRecipient,
} from "age-encryption";
import { beforeAll, describe, expect, it } from "vitest";
import { recordAccountDeletion } from "./account-deletion-log";
import {
  createMemoryBucket,
  type MemoryBucket,
} from "./account-deletion-log-test-helpers";

const AUTH_KEY = "test-auth-key";
const USER_ID = "3f2b8c1e-5d4a-4e7b-9a60-1c2d3e4f5a6b";
const EMAIL = "archer@example.test";
// DBのjsonb_build_objectがtimestamptzから出す形。
const CREATED_AT = "2026-12-07T03:04:05.123456+00:00";
const NOW = new Date("2026-11-21T12:34:56.000Z");
const PROVISION_PREFIX = `provision-records/${USER_ID}/`;
const DELETION_KEY = `deletions/${USER_ID}`;

// 鍵の組はテストの実行ごとに作り、秘密鍵をリポジトリに置かない。本番の公開鍵と同じX25519の形にする。
let identity: string;
let recipient: string;

beforeAll(async () => {
  identity = await generateX25519Identity();
  recipient = await identityToRecipient(identity);
});

function post(
  body: BodyInit | null,
  authorization: string | null = `Bearer ${AUTH_KEY}`,
) {
  return new Request("https://worker.test/", {
    method: "POST",
    headers: {
      ...(authorization === null ? {} : { Authorization: authorization }),
      "Content-Type": "application/json",
    },
    body,
  });
}

function deletionBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    user_id: USER_ID,
    email: EMAIL,
    created_at: CREATED_AT,
    ...overrides,
  });
}

function postDeletion(authorization?: string | null) {
  return post(deletionBody(), authorization);
}

function dependencies(
  bucket = createMemoryBucket(),
  authKey: string | undefined = AUTH_KEY,
) {
  return { bucket, authKey, ageRecipient: recipient, now: () => NOW };
}

function provisionKeys(bucket: MemoryBucket) {
  return [...bucket.objects.keys()].filter((key) =>
    key.startsWith(PROVISION_PREFIX),
  );
}

function asText(value: string | Uint8Array | undefined) {
  return typeof value === "string" ? value : new TextDecoder().decode(value);
}

async function decrypt(value: string | Uint8Array | undefined) {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  if (bytes === undefined) {
    throw new Error("法定記録が置かれていない");
  }
  return JSON.parse(await decrypter.decrypt(bytes, "text"));
}

describe("削除の記録を受け取る", () => {
  it("正しい要求は、法定記録と削除の記録を置いて成功し、法定記録は秘密鍵で受け取った3項目だけに復号できる", async () => {
    // Given
    const bucket = createMemoryBucket();

    // When
    const response = await recordAccountDeletion(
      postDeletion(),
      dependencies(bucket),
    );

    // Then
    expect(response.ok, `status ${response.status}`).toBe(true);
    const [provisionKey, ...extraProvisionKeys] = provisionKeys(bucket);
    expect(extraProvisionKeys).toEqual([]);
    expect([...bucket.objects.keys()].sort()).toEqual(
      [DELETION_KEY, provisionKey].sort(),
    );
    for (const [key, value] of bucket.objects) {
      expect(asText(value), key).not.toContain(EMAIL);
      expect(asText(value), key).not.toContain(CREATED_AT);
    }
    expect(await decrypt(bucket.objects.get(provisionKey))).toStrictEqual({
      email: EMAIL,
      created_at: CREATED_AT,
      deleted_at: "2026-11-21T12:34:56.000Z",
    });
    expect(JSON.parse(asText(bucket.objects.get(DELETION_KEY)))).toEqual({
      user_id: USER_ID,
      recorded_at: "2026-11-21T12:34:56.000Z",
    });
  });

  it("以前の法定記録と削除の記録が既にある利用者の再試行は、以前の記録を変えずに今回の法定記録を別に置いて成功する", async () => {
    // Given
    const bucket = createMemoryBucket();
    const previousKey = `${PROVISION_PREFIX}2026-11-20T00:00:00.000Z.age`;
    const previousRecord = new Uint8Array([1, 2, 3]);
    bucket.objects.set(previousKey, previousRecord);
    bucket.objects.set(DELETION_KEY, "first");

    // When
    const response = await recordAccountDeletion(
      postDeletion(),
      dependencies(bucket),
    );

    // Then
    expect(response.ok, `status ${response.status}`).toBe(true);
    expect(bucket.objects.get(previousKey)).toBe(previousRecord);
    expect(bucket.objects.get(DELETION_KEY)).toBe("first");
    const currentKeys = provisionKeys(bucket).filter(
      (key) => key !== previousKey,
    );
    expect(currentKeys).toHaveLength(1);
    expect(await decrypt(bucket.objects.get(currentKeys[0]))).toStrictEqual({
      email: EMAIL,
      created_at: CREATED_AT,
      deleted_at: "2026-11-21T12:34:56.000Z",
    });
  });
});

describe("削除の記録を拒否する", () => {
  it.each([
    ["鍵が無い", null],
    ["鍵が誤り", "Bearer wrong-key"],
    ["鍵の長さが違う", `Bearer ${AUTH_KEY}x`],
    ["Bearerの形式でない", AUTH_KEY],
    ["Bearerの後が空", "Bearer "],
  ])("%s要求は、401で拒否し、何も置かない", async (_label, authorization) => {
    // Given
    const bucket = createMemoryBucket();

    // When
    const response = await recordAccountDeletion(
      postDeletion(authorization),
      dependencies(bucket),
    );

    // Then
    expect(response.status).toBe(401);
    expect(bucket.objects.size).toBe(0);
  });

  it.each([
    ["利用者IDが文字列でない", deletionBody({ user_id: 123 })],
    [
      "利用者IDの項目が無い",
      JSON.stringify({ id: USER_ID, email: EMAIL, created_at: CREATED_AT }),
    ],
    [
      "メールアドレスの項目が無い",
      JSON.stringify({ user_id: USER_ID, created_at: CREATED_AT }),
    ],
    ["本文がnull", "null"],
    ["本文が壊れている", "{"],
  ])("%sの要求は、400で拒否し、何も置かない", async (_label, body) => {
    // Given
    const bucket = createMemoryBucket();

    // When
    const response = await recordAccountDeletion(
      post(body),
      dependencies(bucket),
    );

    // Then
    expect(response.status).toBe(400);
    expect(bucket.objects.size).toBe(0);
  });

  it("鍵が設定されていないWorkerは、正しそうな鍵でも500を返し、何も置かない", async () => {
    // Given
    const bucket = createMemoryBucket();

    // When
    const response = await recordAccountDeletion(
      postDeletion("Bearer undefined"),
      { ...dependencies(bucket), authKey: undefined },
    );

    // Then
    expect(response.status).toBe(500);
    expect(bucket.objects.size).toBe(0);
  });
});

describe("R2が失敗するとき", () => {
  it("法定記録の書込みが失敗したときは、削除を取り消せるように失敗を返し、削除の記録を置かない", async () => {
    // Given
    const bucket = createMemoryBucket();
    bucket.failPutPrefix = "provision-records/";

    // When
    const response = await recordAccountDeletion(
      postDeletion(),
      dependencies(bucket),
    );

    // Then
    expect(response.ok, `status ${response.status}`).toBe(false);
    expect(bucket.objects.has(DELETION_KEY)).toBe(false);
  });

  it("削除の記録の書込みが失敗したときは、削除を取り消せるように成功でなく失敗を返す", async () => {
    // Given
    const bucket = createMemoryBucket();
    bucket.failPutPrefix = "deletions/";

    // When
    const response = await recordAccountDeletion(
      postDeletion(),
      dependencies(bucket),
    );

    // Then
    expect(response.status).toBe(502);
    expect(bucket.objects.has(DELETION_KEY)).toBe(false);
  });

  it("存在の確認が失敗したときは、失敗を返し、削除の記録を置かない", async () => {
    // Given
    const bucket = createMemoryBucket();
    bucket.failHead = true;

    // When
    const response = await recordAccountDeletion(
      postDeletion(),
      dependencies(bucket),
    );

    // Then
    expect(response.ok, `status ${response.status}`).toBe(false);
    expect(bucket.objects.has(DELETION_KEY)).toBe(false);
  });
});
