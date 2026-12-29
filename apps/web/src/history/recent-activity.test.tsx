import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import type { RoundListItem } from "@/rounds";
import { roundListItem } from "@/rounds/parts/card-items-test-helpers";
import { startLocalRound } from "@/rounds/rounds-test-helpers";
import { AppLinkProvider } from "@/shell";
import { installFakeViewport } from "@/shell/fake-viewport-test-helpers";
import { setupScreen } from "./history-screen-test-helpers";
import { DEFAULT_HISTORY_INPUT, type HistoryInput } from "./input";
import type { HistoryPage } from "./list";
import { RecentActivity } from "./recent-activity";

const roundsText = translatorFor("rounds");
const sharedText = translatorFor("shared");

// 自分は`user-1`。
const TEAM = { id: "team-1", memberIds: ["user-1", "user-mate"] };
const HOME_INPUT: HistoryInput = DEFAULT_HISTORY_INPUT;
const TEAM_INPUT: HistoryInput = {
  ...DEFAULT_HISTORY_INPUT,
  teamId: TEAM.id,
  ownerIds: TEAM.memberIds,
};
const SCREENS = [
  ["ホーム", null, HOME_INPUT],
  ["チーム", TEAM, TEAM_INPUT],
] as const;

let rig: Awaited<ReturnType<typeof setupScreen>>;
let viewport: ReturnType<typeof installFakeViewport>;

const item = (id: string, name: string, overrides = {}): RoundListItem =>
  roundListItem({ id, name, ownerNames: ["佐藤"], ...overrides });

// 実施日の順でも名前の順でもない並び。端末が並べ直さないことを見分けられる。
const items = [
  item("round-2", "午後練習", { roundDate: "2026-09-10" }),
  item("round-1", "午前練習", { roundDate: "2026-09-16" }),
];

const page = (
  list: RoundListItem[],
  after: HistoryPage["after"] = null,
): { status: "ok"; data: HistoryPage } => ({
  status: "ok",
  // `acceptedAt`は、`loadPage`の差し替えが呼んだ時点の受け付けの数にする。
  data: { items: list, after, acceptedAt: 0 },
});

type Team = { id: string; memberIds: string[] } | null;

const recentOf = (team: Team, follow: (path: string) => void = () => {}) => (
  <AppLinkProvider follow={follow}>
    <RecentActivity team={team} />
  </AppLinkProvider>
);

const renderRecent = (team: Team, follow?: (path: string) => void) =>
  render(recentOf(team, follow), { wrapper: rig.wrapper });

const heading = () =>
  screen.queryByRole("heading", { name: roundsText("recentActivityHeading") });
const moreLink = () =>
  screen.queryByRole("link", { name: roundsText("recentActivityMore") });
const emptyText = () => screen.queryByText(roundsText("historyEmpty"));
const spinner = () => screen.queryByTestId("waiting-spinner");
const retryButton = () =>
  screen.findByRole("button", { name: sharedText("fetchRetry") });
const cardUrls = () =>
  screen
    .getAllByRole("link")
    .map(
      (link) => new URL(link.getAttribute("href") ?? "", "http://localhost"),
    );

async function chooseFromMenu(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  testId: "round-delete" | "round-leave",
) {
  const card = screen.getByText(name).closest("li");
  if (!card) throw new Error(`round item not found: ${name}`);
  await user.click(
    card.querySelector("[data-testid=round-menu-trigger]") as Element,
  );
  await user.click(await screen.findByTestId(testId));
}

async function setup(options: Parameters<typeof setupScreen>[0] = {}) {
  rig = await setupScreen(options);
  rig.loadPage.mockReturnValue(new Promise(() => {}));
}

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  viewport = installFakeViewport();
  await setup();
});

afterEach(() => {
  cleanup();
  viewport.restore();
  vi.restoreAllMocks();
});

describe("RecentActivity", () => {
  describe("表示", () => {
    it("ホームは、記憶した条件でなく既定の条件で5件を1回取得し、返された順にクエリの無いカードを、所有者の名前と「もっと見る」なしで出す", async () => {
      // Given
      rig.history.writeInput({ ...DEFAULT_HISTORY_INPUT, format: "indoor" });
      rig.loadPage.mockResolvedValue(page(items));

      // When
      renderRecent(null);

      // Then
      await screen.findByText("午後練習");
      expect(rig.loadPage).toHaveBeenCalledExactlyOnceWith(HOME_INPUT, null, 5);
      expect(heading()).toBeInTheDocument();
      expect(cardUrls().map((url) => url.pathname + url.search)).toEqual([
        "/rounds/round-2",
        "/rounds/round-1",
      ]);
      expect(screen.queryByText("佐藤")).toBeNull();
      expect(moreLink()).toBeNull();
    });

    it("チームは、そのチームと全てのメンバーの条件で取得し、所有者の名前を出して、カードの遷移元をチームの詳細にする", async () => {
      // Given
      rig.loadPage.mockResolvedValue(page(items));

      // When
      renderRecent(TEAM);

      // Then
      await screen.findByText("午後練習");
      expect(rig.loadPage).toHaveBeenCalledExactlyOnceWith(TEAM_INPUT, null, 5);
      expect(screen.getAllByText("佐藤")).toHaveLength(2);
      expect(cardUrls().map((url) => url.searchParams.get("from"))).toEqual([
        "/teams/team-1",
        "/teams/team-1",
      ]);
    });

    it("取得したラウンドがこの端末で入力中のものだけで続きがあれば、カードも無いことの文も出さず、「もっと見る」を出す", async () => {
      // Given
      const roundId = startLocalRound(rig.rounds, "2026-09-15");
      rig.loadPage.mockResolvedValue(
        page([item(roundId, "入力中のラウンド")], { v1: 1 }),
      );

      // When
      renderRecent(null);

      // Then
      await waitFor(() => expect(moreLink()).toBeInTheDocument());
      expect(screen.queryByText("入力中のラウンド")).toBeNull();
      expect(emptyText()).toBeNull();
    });

    it("0件で続きが無ければ、無いことの文を出し、「もっと見る」は出さない", async () => {
      // Given
      rig.loadPage.mockResolvedValue(page([]));

      // When
      renderRecent(null);

      // Then
      expect(
        await screen.findByText(roundsText("historyEmpty")),
      ).toBeInTheDocument();
      expect(moreLink()).toBeNull();
    });
  });

  describe("「もっと見る」", () => {
    it.each(SCREENS)(
      "%sで押すと、表示の条件を書き、記憶した表示を消して、戻りの印の無い点数一覧へ移る",
      async (_label, team, expected) => {
        // Given
        rig.history.writeInput({ ...DEFAULT_HISTORY_INPUT, format: "indoor" });
        rig.history.remember({ page: page(items).data, scrollTop: 10 });
        rig.loadPage.mockResolvedValue(page(items, { v1: 1 }));
        const follow = vi.fn();
        const user = userEvent.setup();
        renderRecent(team, follow);
        const link = await screen.findByRole("link", {
          name: roundsText("recentActivityMore"),
        });
        expect(link).toHaveAttribute("href", "/rounds/history");

        // When
        await user.click(link);

        // Then
        expect(rig.history.readInput()).toEqual(expected);
        expect(rig.history.recall()).toBeNull();
        expect(follow).toHaveBeenCalledExactlyOnceWith("/rounds/history");
      },
    );
  });

  describe("取得の状態", () => {
    it("取得中は、見出しと待ちを出し、カードも無いことの文も出さない", () => {
      // When
      renderRecent(null);

      // Then
      expect(heading()).toBeInTheDocument();
      expect(spinner()).toBeInTheDocument();
      expect(screen.queryByRole("listitem")).toBeNull();
      expect(emptyText()).toBeNull();
    });

    it("失敗を示して再試行でき、同じ条件で取り直して表示する", async () => {
      // Given
      rig.loadPage
        .mockResolvedValueOnce({ status: "error" })
        .mockResolvedValueOnce(page(items));
      const user = userEvent.setup();
      renderRecent(TEAM);
      const retry = await retryButton();
      expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();

      // When
      await user.click(retry);

      // Then
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(rig.loadPage.mock.calls).toEqual([
        [TEAM_INPUT, null, 5],
        [TEAM_INPUT, null, 5],
      ]);
    });

    it("オフラインを示し、通信が戻ると取り直して表示する", async () => {
      // Given
      rig.connectivity.goOffline();
      rig.loadPage
        .mockResolvedValueOnce({ status: "offline" })
        .mockResolvedValueOnce(page(items));
      renderRecent(null);
      expect(
        await screen.findByText(sharedText("offline")),
      ).toBeInTheDocument();

      // When
      await act(async () => rig.connectivity.goOnline());

      // Then
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByText(sharedText("offline"))).toBeNull();
    });
  });

  describe("カードの操作と読み直し", () => {
    it("削除を確定すると、確認を閉じ、読み直しの結果に含まれていてもそのカードを出さない", async () => {
      // Given
      rig.loadPage
        .mockResolvedValueOnce(page(items))
        .mockResolvedValue(page([...items, item("round-3", "夕方練習")]));
      const user = userEvent.setup();
      renderRecent(null);
      await screen.findByText("午前練習");
      await chooseFromMenu(user, "午前練習", "round-delete");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));

      // Then
      expect(await screen.findByText("夕方練習")).toBeInTheDocument();
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByText("午前練習")).toBeNull();
      expect(screen.queryByTestId("confirm-dialog-confirm")).toBeNull();
    });

    it("ラウンドから抜けると読み直し、読み直しの間も失敗した後も前のカードのままにする", async () => {
      // Given
      const reply =
        Promise.withResolvers<
          Awaited<ReturnType<typeof rig.history.loadPage>>
        >();
      rig.loadPage
        .mockResolvedValueOnce(
          page(items.map((round) => ({ ...round, deletable: false }))),
        )
        .mockReturnValueOnce(reply.promise);
      const user = userEvent.setup();
      renderRecent(TEAM);
      await screen.findByText("午前練習");
      await chooseFromMenu(user, "午前練習", "round-leave");

      // When
      await user.click(screen.getByTestId("confirm-dialog-confirm"));
      await waitFor(() => expect(rig.loadPage).toHaveBeenCalledTimes(2));
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(spinner()).toBeNull();
      await act(async () => reply.resolve({ status: "error" }));

      // Then
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(screen.getByText("午後練習")).toBeInTheDocument();
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
      expect(spinner()).toBeNull();
    });

    it("チームのメンバーが変わったときだけ、前のカードを残して、新しいメンバーで取り直す", async () => {
      // Given
      const reply =
        Promise.withResolvers<
          Awaited<ReturnType<typeof rig.history.loadPage>>
        >();
      rig.loadPage
        .mockResolvedValueOnce(page(items))
        .mockReturnValueOnce(reply.promise);
      const { rerender } = renderRecent(TEAM);
      await screen.findByText("午前練習");
      // 同じメンバーの別の配列では、取り直さない。
      await act(async () =>
        rerender(recentOf({ ...TEAM, memberIds: [...TEAM.memberIds] })),
      );
      expect(rig.loadPage).toHaveBeenCalledTimes(1);

      // When
      await act(async () =>
        rerender(recentOf({ ...TEAM, memberIds: ["user-1"] })),
      );
      expect(screen.getByText("午前練習")).toBeInTheDocument();
      expect(spinner()).toBeNull();
      await act(async () => reply.resolve(page([item("round-3", "夕方練習")])));

      // Then
      expect(screen.getByText("夕方練習")).toBeInTheDocument();
      expect(screen.queryByText("午前練習")).toBeNull();
      expect(rig.loadPage).toHaveBeenCalledTimes(2);
      expect(rig.loadPage).toHaveBeenLastCalledWith(
        { ...TEAM_INPUT, ownerIds: ["user-1"] },
        null,
        5,
      );
    });

    it("最初の取得を待つ間にサーバーの受け付けがあれば、もう一度取り直して、後の結果を表示する", async () => {
      // Given
      cleanup();
      await setup({ fakeAccepted: true });
      const first =
        Promise.withResolvers<
          Awaited<ReturnType<typeof rig.history.loadPage>>
        >();
      rig.loadPage
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(page(items));
      renderRecent(null);

      // When
      await act(async () => rig.accept());
      await act(async () => first.resolve(page([])));

      // Then
      expect(await screen.findByText("午後練習")).toBeInTheDocument();
      expect(rig.loadPage).toHaveBeenCalledTimes(2);
      expect(emptyText()).toBeNull();
    });
  });
});
