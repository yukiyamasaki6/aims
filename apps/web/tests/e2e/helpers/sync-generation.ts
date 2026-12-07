import type { Client } from "pg";
import { connectLocalDb, withLocalDb } from "./local-db";

// 同期の世代(`sync_generation`)はDB全体で1行で、変えると全ての端末の記録に及ぶ。
// ケースはadvisory lockを持って実行し、世代を変えるケースだけが排他で持つ。
export type SyncGenerationAccess = "shared" | "exclusive";

const LOCK_KEY = "hashtext('aims:e2e:sync-generation')";
const LOCK_WAIT_SECONDS = 150;
// 後始末の文が終わらないときに、接続を残さないための上限。
const RESTORE_TIMEOUT = "15s";

type GenerationRow = { generation: string; created_at: string };

async function lock(client: Client, access: SyncGenerationAccess) {
  const name =
    access === "exclusive" ? "pg_advisory_lock" : "pg_advisory_lock_shared";
  await client.query(`set lock_timeout = '${LOCK_WAIT_SECONDS}s'`);
  try {
    await client.query(`select ${name}(${LOCK_KEY})`);
  } catch (cause) {
    throw new Error(
      `同期の世代のadvisory lock(${access})を取得できませんでした(待ちの上限は${LOCK_WAIT_SECONDS}秒)。`,
      { cause },
    );
  }
}

async function readRow(client: Client): Promise<GenerationRow | undefined> {
  const { rows } = await client.query<GenerationRow>(
    "select generation, created_at::text from public.sync_generation",
  );
  return rows[0];
}

async function restoreRow(client: Client, row: GenerationRow | undefined) {
  await client.query(`set statement_timeout = '${RESTORE_TIMEOUT}'`);
  await client.query("delete from public.sync_generation");
  if (!row) return;
  await client.query(
    "insert into public.sync_generation (generation, created_at) values ($1, $2)",
    [row.generation, row.created_at],
  );
}

// lockを持って実行する。排他の場合は、終わりに世代の行を、有無も値も元に戻してから解放する。
// 接続を閉じると、lockは解放される。
export async function withSyncGenerationLock(
  access: SyncGenerationAccess,
  run: () => Promise<void>,
) {
  const client = await connectLocalDb();
  try {
    await lock(client, access);
    if (access === "shared") {
      await run();
      return;
    }
    const before = await readRow(client);
    try {
      await run();
    } finally {
      await restoreRow(client, before);
    }
  } finally {
    await client.end();
  }
}

// 復旧の再同期(recovery/scripts/lib/data.sh の resync。recovery/mechanism.md の「クライアントの再同期」)と同じ文で、世代を置き直す。排他のlockを持つケースだけが呼ぶ。
export function placeSyncGeneration() {
  return withLocalDb((client) =>
    client.query(
      `insert into public.sync_generation (generation) values (gen_random_uuid())
       on conflict (id) do update set generation = excluded.generation, created_at = now()`,
    ),
  );
}
