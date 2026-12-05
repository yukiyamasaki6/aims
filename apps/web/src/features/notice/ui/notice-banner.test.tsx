import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { NoticeSource } from "../application/notice-source";
import type { Notice } from "../domain/notice";
import { createFetchNoticeSource } from "../infrastructure/fetch-notice-source";
import { NoticeBanner } from "./notice-banner";

const t = translatorFor("notice");
const FIVE_MINUTES = 5 * 60 * 1000;

const noticeWith = (body: string): Notice => ({
  body,
  publishedAt: Date.UTC(2026, 11, 1, 0, 0),
});

// 配信している告知を、テストが差し替える。読み込みの回数を数える。
function fakeSource(initial: Notice | null) {
  const published = { notice: initial };
  const read = vi.fn<NoticeSource["read"]>(async () => published.notice);
  return { published, read, source: { read } };
}

let visibility: DocumentVisibilityState = "visible";

beforeEach(() => {
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function shown(source: NoticeSource) {
  const view = render(
    <IntlTestProvider>
      <NoticeBanner source={source}>
        <p>画面の内容</p>
      </NoticeBanner>
    </IntlTestProvider>,
  );
  await advance(0);
  return view;
}

const banner = () => screen.queryByRole("region", { name: t("bannerLabel") });

async function emit(target: Window | Document, type: string) {
  await act(async () => {
    target.dispatchEvent(new Event(type));
  });
}

async function becomeVisibility(next: DocumentVisibilityState) {
  visibility = next;
  await emit(document, "visibilitychange");
}

describe("NoticeBanner", () => {
  describe("表示", () => {
    it("告知があれば、起動で読んで本文を画面の内容とともに表示する", async () => {
      // Given
      const fake = fakeSource(noticeWith("サービスを停止しています。"));

      // When
      await shown(fake.source);

      // Then
      expect(banner()?.textContent).toContain("サービスを停止しています。");
      expect(screen.getByText("画面の内容")).toBeTruthy();
      expect(fake.read).toHaveBeenCalledTimes(1);
    });

    it("見出しの文言は、出した日時を日本時間で「お知らせ(12月1日 09:00)」と示す", async () => {
      // Given
      const fake = fakeSource(noticeWith("本文"));

      // When
      await shown(fake.source);

      // Then
      expect(screen.getByText("お知らせ(12月1日 09:00)")).toBeTruthy();
    });

    it("手順書の戻せないときの文例を本文にすると、戻せないこと、失われた範囲、お詫びを全て表示する", async () => {
      // Given
      const body = [
        "障害で失われたデータは、元に戻せませんでした。",
        "11月30日の記録のデータは失われました。",
        "ご迷惑をおかけし、申し訳ありません。",
      ].join("\n");

      // When
      await shown(fakeSource(noticeWith(body)).source);

      // Then
      expect(
        screen.getByText((_, element) => element?.textContent === body, {
          selector: "p",
        }),
      ).toBeTruthy();
    });

    it("告知が無ければ、告知を出さず画面の内容を表示する", async () => {
      // Given
      const fake = fakeSource(null);

      // When
      await shown(fake.source);

      // Then
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it.each([
      {
        state: "文書の形が違う",
        respond: async () => new Response('{"notice": {"body": "本文"}}'),
      },
      {
        state: "オフラインで文書を読めない",
        respond: async (): Promise<Response> => {
          throw new TypeError("Failed to fetch");
        },
      },
    ])("$stateときは、告知を出さない", async ({ respond }) => {
      // Given
      vi.stubGlobal("fetch", vi.fn(respond));

      // When
      await shown(createFetchNoticeSource("/notice.json"));

      // Then
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it("表示している間にオフラインになると、告知を隠す", async () => {
      // Given
      const fake = fakeSource(noticeWith("停止中です。"));
      await shown(fake.source);
      // オフラインでは、告知の文書を読めない。
      fake.published.notice = null;
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);

      // When
      await emit(window, "offline");

      // Then
      expect(banner()).toBeNull();
    });
  });

  describe("オフラインへの移行と読み込みの重なり", () => {
    it("オフラインになる前に始めた読み込みの結果は、後から届いても表示しない", async () => {
      // Given
      const slow = Promise.withResolvers<Notice | null>();
      const fake = fakeSource(null);
      fake.read.mockReturnValueOnce(slow.promise);
      await shown(fake.source);
      await emit(window, "offline");

      // When
      await act(async () => slow.resolve(noticeWith("停止中です。")));

      // Then
      expect(banner()).toBeNull();
    });
  });

  describe("読み直し", () => {
    it.each([
      {
        trigger: "画面が見える状態になる",
        happen: async () => {
          await becomeVisibility("hidden");
          await becomeVisibility("visible");
        },
      },
      { trigger: "通信が復帰する", happen: () => emit(window, "online") },
    ])("$triggerと、読み直して出た告知を表示する", async ({ happen }) => {
      // Given
      const fake = fakeSource(null);
      await shown(fake.source);
      fake.published.notice = noticeWith("停止中です。");

      // When
      await happen();

      // Then
      expect(banner()?.textContent).toContain("停止中です。");
      expect(fake.read).toHaveBeenCalledTimes(2);
    });

    it("画面が見えている間は、5分ごとに読み直す", async () => {
      // Given
      const fake = fakeSource(null);
      await shown(fake.source);

      // When
      await advance(FIVE_MINUTES - 1);
      const before = fake.read.mock.calls.length;
      await advance(1);
      const reached = fake.read.mock.calls.length;
      await advance(1);
      const after = fake.read.mock.calls.length;
      await advance(FIVE_MINUTES - 1);
      const next = fake.read.mock.calls.length;

      // Then
      expect([before, reached, after, next]).toEqual([1, 2, 2, 3]);
    });

    it("画面が見えない間は、5分を過ぎても読み直さず、見えない状態への変化でも読み直さない", async () => {
      // Given
      const fake = fakeSource(null);
      await shown(fake.source);

      // When
      await becomeVisibility("hidden");
      await advance(FIVE_MINUTES * 3);

      // Then
      expect(fake.read).toHaveBeenCalledTimes(1);
    });

    it("書き換えた本文と告知の解除を、読み直しで反映する", async () => {
      // Given
      const fake = fakeSource(noticeWith("停止中です。"));
      await shown(fake.source);
      fake.published.notice = noticeWith("再開しました。");

      // When
      await advance(FIVE_MINUTES);
      const updated = banner()?.textContent;
      fake.published.notice = null;
      await advance(FIVE_MINUTES);

      // Then
      expect(updated).toContain("再開しました。");
      expect(updated).not.toContain("停止中です。");
      expect(banner()).toBeNull();
      expect(screen.getByText("画面の内容")).toBeTruthy();
    });

    it("先に始めた読み込みが後から終わっても、後に始めた読み込みの結果を表示し続ける", async () => {
      // Given
      const slow = Promise.withResolvers<Notice | null>();
      const fake = fakeSource(noticeWith("再開しました。"));
      fake.read.mockReturnValueOnce(slow.promise);
      await shown(fake.source);
      await emit(window, "online");

      // When
      await act(async () => slow.resolve(noticeWith("停止中です。")));

      // Then
      expect(banner()?.textContent).toContain("再開しました。");
    });

    it("画面から外した後は、時間の経過、画面の状態、通信の復帰で読み直さず、タイマーを残さない", async () => {
      // Given
      const fake = fakeSource(null);
      const view = await shown(fake.source);

      // When
      view.unmount();
      await emit(window, "online");
      await becomeVisibility("visible");
      await advance(FIVE_MINUTES);

      // Then
      expect(fake.read).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
