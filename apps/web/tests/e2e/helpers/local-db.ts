import { Client } from "pg";

// ローカルのテスト用DBだけに接続する。ホストが手元でなければ、本番へ向けた書き換えを避けるため実行しない。
const LOCAL_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

async function connectLocalDb(): Promise<Client> {
  const connectionString = process.env.E2E_DATABASE_URL ?? LOCAL_DATABASE_URL;
  const url = new URL(connectionString);
  // `?host=`などのクエリは、検査したホストと別の接続先へ向けられるため認めない。
  if (!LOCAL_HOSTS.has(url.hostname) || url.search !== "")
    throw new Error(
      "E2Eのテスト用DBは、クエリを含まないローカルのホストの接続文字列だけを使える。",
    );
  const client = new Client({ connectionString });
  await client.connect();
  return client;
}

export async function withLocalDb<T>(
  run: (client: Client) => Promise<T>,
): Promise<T> {
  const client = await connectLocalDb();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

// ラウンドの所有者を、DBへ直接加える。番号を指定すると、その番号を持つ所有者にする。
export function addOwner(input: {
  roundId: string;
  userId: string;
  shooterNumber?: number;
}) {
  return withLocalDb(async (client) => {
    await client.query(
      "insert into public.round_owners (round_id, user_id, shooter_number) values ($1, $2, $3)",
      [input.roundId, input.userId, input.shooterNumber ?? null],
    );
  });
}
