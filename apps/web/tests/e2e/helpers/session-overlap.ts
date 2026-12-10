import type { BrowserContext, Page } from "@playwright/test";
import { SIGN_IN_PATH } from "@/routes";
import { PROXY_PATH, settleInflight } from "./inflight";
import { isOffline } from "./service-worker";
import {
  AUTH_COOKIE,
  encodeStoredSession,
  readStoredSessionCookie,
} from "./stored-session";

// セッションの更新の重なりを、決まった順序で起こすためのヘルパー。
// ブラウザがセッションを更新している通信の間に、別の書き手(proxy.tsのサーバー側の更新)が保存先のCookieを書き換えると、
// auth-jsは自分の更新結果を捨て、保存先には別の書き手の有効なセッションが残る。

const TOKEN_API = "**/auth/v1/token*";
// 別の書き手として重ねる要求だけを、Cookieを差し替える対象から外す印。
const OVERLAP_MARK = "e2e-session-overlap";

// 端末に保存されたセッションのexpires_atだけを過去にし、次のセッションの読み取りで、ブラウザが更新を始める状態にする。
// 重ねる時より前にproxy.tsがサーバー側で更新してCookieを新しくすると、ブラウザが更新しなくなる。
// そのため、proxy.tsへの要求では期限を書き換える前のCookieを送ってサーバー側で更新させず、応答のSet-Cookieも除く。
async function expireStoredSession(context: BrowserContext) {
  const { cookie: stored, session } = await readStoredSessionCookie(context);
  session.expires_at = Math.floor(Date.now() / 1000) - 10;
  const expired = encodeStoredSession(session);
  // route以降に始まる要求はSet-Cookieを除かれるが、それより前に送った要求の応答には、有効なセッションのSet-Cookieが残っている。
  // それらが期限の書き換えの後に届くと期限を元に戻し、ブラウザが更新を始めなくなるため、終わってから書き換える。
  // Service Workerを通る要求も対象にするため、contextで扱う。
  // route.continueではCookieの差し替えが効かず、route.fetchは応答のSet-Cookieを保存先へ書くため、Nodeから送って応答を返す。
  await context.route(
    (url) =>
      PROXY_PATH.test(url.pathname) && !url.searchParams.has(OVERLAP_MARK),
    async (route) => {
      const request = route.request();
      const headers = await request.allHeaders();
      if (headers.cookie) {
        headers.cookie = headers.cookie.replace(
          `${AUTH_COOKIE}=${expired}`,
          `${AUTH_COOKIE}=${stored.value}`,
        );
      }
      const body = request.postDataBuffer();
      const response = await fetch(request.url(), {
        method: request.method(),
        headers,
        body: body ? new Uint8Array(body) : undefined,
        redirect: "manual",
      });
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        // 本文はfetchが展開済みのため、符号化と長さの見出しも除く。
        if (
          !["set-cookie", "content-encoding", "content-length"].includes(name)
        ) {
          responseHeaders[name] = value;
        }
      });
      // テストが終わった後に届いた応答は返せないため、その失敗は無視する。
      await route
        .fulfill({
          status: response.status,
          headers: responseHeaders,
          body: Buffer.from(await response.arrayBuffer()),
        })
        .catch(() => {});
    },
  );
  await settleInflight(context);
  await context.addCookies([{ ...stored, value: expired }]);
}

// 別の書き手としてproxy.tsにサーバー側でセッションを更新させ、Set-Cookieで保存先を書き換えさせる。
// 認証済みのサインイン画面への要求はホームへの転送になり、転送の応答がSet-Cookieを持つ。転送は追わない。
async function writeFromServer(page: Page) {
  await page.evaluate(
    async ({ mark, path }) => {
      await fetch(`${path}?${mark}=1`, { redirect: "manual" });
    },
    { mark: OVERLAP_MARK, path: SIGN_IN_PATH },
  );
}

// 重ねた更新を通すまで待つ上限。オンラインに戻ってからの更新と別の書き手の書き換えに足りる長さ。
const OVERLAP_TIMEOUT_MS = 10_000;

// セッションの期限を来させ、ブラウザの次のセッションの更新の通信を止める。
// オフラインの間に届いた更新は、実機の回線断のように通信の失敗にして止めない(ブラウザは更新をやり直す)。オフラインの間は別の書き手も通信できないためである。
// requestedは更新が始まったときに解決する。releaseは、別の書き手に保存先を書き換えさせてから止めていた更新を通し、passedはそれを通したときに解決する。
// 別の書き手の書き換えに失敗したときは、止めていた更新を通してpassedを失敗にする。
async function holdNextRefresh(page: Page) {
  const requested = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const passed = Promise.withResolvers<void>();
  // 待つ前に失敗しても未処理の拒否にしない。待つ側には失敗が届く。
  passed.promise.catch(() => {});
  let held = false;
  // Supabaseへの通信はService Workerを通るため、contextで扱う。
  await page.context().route(TOKEN_API, async (route) => {
    if (isOffline(page.context())) {
      await route.abort("internetdisconnected");
      return;
    }
    if (held) {
      await route.continue();
      return;
    }
    held = true;
    requested.resolve();
    await released.promise;
    const written = writeFromServer(page);
    await written.catch(() => {});
    await route.continue();
    await written.then(passed.resolve, passed.reject);
  });
  // 期限を来させた直後の更新も止めるため、止める準備の後に期限を来させる。
  await expireStoredSession(page.context());
  return {
    requested: requested.promise,
    release: () => released.resolve(),
    passed: passed.promise,
  };
}

// セッションの期限を来させ、ブラウザの次のセッションの更新を、すぐに別の書き手の更新と重ねる。
// waitForOverlapは、重ねた更新を通すまで待つ。呼んでから上限までに通せなければ、更新の要求が届いたかを添えて失敗にする。
export async function overlapNextRefresh(page: Page) {
  const { requested, release, passed } = await holdNextRefresh(page);
  let refreshStarted = false;
  void requested.then(() => {
    refreshStarted = true;
    release();
  });
  return {
    waitForOverlap: async () => {
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `${OVERLAP_TIMEOUT_MS}ミリ秒以内に、ブラウザのセッションの更新を別の書き手の更新と重ねて通せなかった(更新の要求が届いたか: ${refreshStarted})`,
              ),
            ),
          OVERLAP_TIMEOUT_MS,
        );
      });
      try {
        await Promise.race([passed, limit]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
