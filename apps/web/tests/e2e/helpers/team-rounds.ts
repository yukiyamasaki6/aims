import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import {
  addRound,
  type Credentials,
  createPreparedUser,
} from "./round-fixtures";
import { createOtherUser, createTeam, nameUser } from "./teams";

// 同じチームの2人。`viewer`は画面の利用者で、`mate`は仲間。
export async function prepareTeammates(page: Page) {
  const viewer = await createPreparedUser(page, "e2e-sharing-viewer");
  const mate = await createOtherUser("e2e-sharing-mate");
  await nameUser(viewer, "佐藤");
  await nameUser(mate, "鈴木");
  await createTeam(mate, "共有", [viewer]);
  return { viewer, mate };
}

// 10点と9点を記録したラウンドを作る。
export async function addScoredRound(
  credentials: Credentials,
  label: string,
  completed: boolean,
) {
  const name = `${label}-${randomUUID()}`;
  const id = await addRound(credentials, name, "2026-08-24", {
    completed,
    shots: [
      { scoreStr: "10", scoreInt: 10 },
      { scoreStr: "9", scoreInt: 9 },
    ],
  });
  return { name, id };
}

// 画面が受けた、ラウンドの取得と点数一覧の取得の応答の本文を集める。
export function collectRoundResponses(page: Page) {
  const bodies: string[] = [];
  page.on("response", async (response) => {
    // 画面の通信は同じオリジンの中継を通るため、パスの末尾で見分ける。
    const { pathname } = new URL(response.url());
    if (!/\/rest\/v1\/(rounds|rpc\/(rounds_list|owned_rounds))$/.test(pathname))
      return;
    // 画面を移ると本文を読めない応答があり、その分は集めない。
    bodies.push(await response.text().catch(() => ""));
  });
  return bodies;
}
