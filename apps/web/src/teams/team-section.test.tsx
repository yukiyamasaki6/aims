import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { teamPath } from "@/routes";
import { AppLinkProvider } from "@/shell";
import { TeamSection } from "./team-section";
import { TeamsProvider } from "./teams-context";
import {
  createTeamsRig,
  FAILED,
  offlineReply,
  renderWithTeams,
  settle,
  teamWith,
} from "./teams-test-helpers";

const nav = vi.hoisted(() => ({ pathname: "/rounds" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
}));

const sharedText = translatorFor("shared");

// 要件に定めた文言。
const HEADING = "チーム";
const JOIN = "チームに参加";

beforeEach(() => {
  nav.pathname = "/rounds";
  localStorage.clear();
});

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

const TWO = [
  teamWith("admin", { id: "team-evening", name: "ゆうれん" }),
  teamWith("member", { id: "team-morning", name: "あされん" }),
];

const closeBeforeRender = () =>
  localStorage.setItem("aims:teams-section", "closed");

function draw(options: Options = {}, arrange?: Arrange) {
  const onNavigate = vi.fn();
  const rig = renderWithTeams(
    <TeamSection onNavigate={onNavigate} />,
    options,
    arrange,
  );
  return { ...rig, onNavigate };
}

// 読み込みは入口が起こすので、テストが手続きで起こす。
async function read(rig: ReturnType<typeof draw>) {
  act(() => rig.teams.list.refresh());
  await settle();
}

async function show(options: Options = {}, arrange?: Arrange) {
  const rig = draw(options, arrange);
  await read(rig);
  return rig;
}

const heading = () => screen.getByRole("button", { name: HEADING });
const joinLink = () => screen.getByRole("link", { name: JOIN });
const linkNames = () =>
  screen.queryAllByRole("link").map((link) => link.textContent);
const busy = () => document.querySelectorAll('[aria-busy="true"]');
const retry = () =>
  screen.getByRole("button", { name: sharedText("fetchRetry") });
const queryRetry = () =>
  screen.queryByRole("button", { name: sharedText("fetchRetry") });
const follows = (before: Element, after: Element) =>
  Boolean(
    before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
  );

const failures: [string, NonNullable<Arrange>, string][] = [
  [
    "error",
    ({ reads }) => {
      reads.teams.mockResolvedValueOnce(FAILED);
    },
    sharedText("fetchFailed"),
  ],
  [
    "offline",
    ({ reads, connectivity }) => {
      reads.teams.mockImplementationOnce(offlineReply(connectivity));
    },
    sharedText("offline"),
  ],
];

describe("TeamSection", () => {
  it("保存が無いと、開いた見出し、名前順の行、「チームに参加」をこの順に出す", async () => {
    // Given

    // When
    await show({ teams: TWO });

    // Then
    expect(heading()).toHaveAttribute("aria-expanded", "true");
    expect(heading()).toHaveAccessibleName(HEADING);
    const links = screen.getAllByRole("link");
    expect(linkNames()).toEqual(["あされん", "ゆうれん", JOIN]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      teamPath("team-morning"),
      teamPath("team-evening"),
      "/teams",
    ]);
    expect(follows(heading(), links[0])).toBe(true);
    expect(busy()).toHaveLength(0);
  });

  it("見出しを押すと閉じ、行と「チームに参加」を外し、移動の通知も一覧の読み込みもしない", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({ teams: TWO });
    const reads = rig.readCount();

    // When
    await user.click(heading());
    await settle();

    // Then
    expect(heading()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
    expect(rig.onNavigate).not.toHaveBeenCalled();
    expect(rig.readCount()).toBe(reads);
  });

  it("閉じた見出しをもう一度押すと、開いた状態に戻る", async () => {
    // Given
    const user = userEvent.setup();
    await show({ teams: TWO });
    await user.click(heading());

    // When
    await user.click(heading());

    // Then
    expect(heading()).toHaveAttribute("aria-expanded", "true");
    expect(linkNames()).toEqual(["あされん", "ゆうれん", JOIN]);
  });

  it("閉じた保存があると、初めから閉じている", async () => {
    // Given
    closeBeforeRender();

    // When
    await show({ teams: TWO });

    // Then
    expect(heading()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("同じ手続きで2つ描いて片方を押すと、両方が同じ状態になる", async () => {
    // Given
    const user = userEvent.setup();
    const rig = renderWithTeams(
      <>
        <TeamSection onNavigate={() => {}} />
        <TeamSection onNavigate={() => {}} />
      </>,
      { teams: TWO },
    );
    act(() => rig.teams.list.refresh());
    await settle();
    const headings = () => screen.getAllByRole("button", { name: HEADING });

    // When
    await user.click(headings()[0]);

    // Then
    for (const button of headings()) {
      expect(button).toHaveAttribute("aria-expanded", "false");
    }
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each([
    ["開いていると、骨組みと「チームに参加」を出す", false, [JOIN]],
    ["閉じていると、骨組みも「チームに参加」も出さない", true, []],
  ])("読み込み中に%s", async (_name, closed, links) => {
    // Given
    if (closed) closeBeforeRender();

    // When
    await show({}, ({ reads }) => {
      reads.teams.mockReturnValue(new Promise<never>(() => {}));
    });

    // Then
    expect(busy().length > 0).toBe(!closed);
    expect(linkNames()).toEqual(links);
  });

  it("所属が無ければ、見出しと「チームに参加」だけを出し、失敗の文言、再試行、骨組みを出さない", async () => {
    // Given
    const none = { teams: [] };

    // When
    await show(none);

    // Then
    expect(screen.getAllByRole("button")).toEqual([heading()]);
    expect(linkNames()).toEqual([JOIN]);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(sharedText("offline"))).toBeNull();
    expect(busy()).toHaveLength(0);
  });

  describe.each([
    ["開いた", false, [JOIN]],
    ["閉じた", true, []],
  ])("%s状態", (_name, closed, initialLinks) => {
    beforeEach(() => {
      if (closed) closeBeforeRender();
    });

    it.each(failures)(
      "一覧が無いまま%sで失敗すると、見出しの後に失敗の文言と再試行を出し、骨組みを出さない",
      async (_kind, arrange, message) => {
        // Given

        // When
        await show({ teams: TWO }, arrange);

        // Then
        expect(follows(heading(), screen.getByText(message))).toBe(true);
        expect(follows(heading(), retry())).toBe(true);
        expect(busy()).toHaveLength(0);
        expect(linkNames()).toEqual(initialLinks);
      },
    );

    it("再試行を押すと読み直し、読めると失敗が消え、開閉は変わらない", async () => {
      // Given
      const user = userEvent.setup();
      await show({ teams: TWO }, ({ reads }) => {
        reads.teams.mockResolvedValueOnce(FAILED);
      });

      // When
      await user.click(retry());
      await settle();

      // Then
      expect(queryRetry()).toBeNull();
      expect(screen.queryByText(sharedText("fetchFailed"))).toBeNull();
      expect(heading()).toHaveAttribute("aria-expanded", String(!closed));
      expect(linkNames()).toEqual(closed ? [] : ["あされん", "ゆうれん", JOIN]);
    });

    it("読めた後の読み直しが失敗すると、失敗を行より前に出し、前の行は開いているときだけ残す", async () => {
      // Given
      const rig = await show({ teams: [teamWith("admin")] });
      rig.reads.teams.mockResolvedValueOnce(FAILED);

      // When
      await read(rig);

      // Then
      const failure = screen.getByText(sharedText("fetchFailed"));
      expect(within(screen.getByRole("alert")).getByRole("button")).toBe(
        retry(),
      );
      expect(linkNames()).toEqual(closed ? [] : ["朝練", JOIN]);
      for (const link of screen.queryAllByRole("link")) {
        expect(follows(failure, link)).toBe(true);
      }
    });
  });

  it("閉じたまま一覧が変わっても開かず、開くと最新の行を出す", async () => {
    // Given
    const user = userEvent.setup();
    closeBeforeRender();
    const rig = await show({ teams: [teamWith("admin")] });
    rig.addTeam(teamWith("member", { id: "team-night", name: "夜練" }));

    // When
    await read(rig);

    // Then
    expect(heading()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();

    // When
    await user.click(heading());

    // Then
    expect(screen.getByRole("link", { name: "夜練" })).toBeInTheDocument();
  });

  it.each(["朝練", JOIN])(
    "「%s」を押すと、画面へ移る項目の押下を1回知らせる",
    async (name) => {
      // Given
      const user = userEvent.setup();
      const rig = await show({ teams: [teamWith("admin")] });

      // When
      await user.click(screen.getByRole("link", { name }));

      // Then
      expect(rig.onNavigate).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["/teams", [JOIN]],
    [teamPath("team-evening"), ["ゆうれん"]],
    ["/teams/join", []],
  ])("パスが%sのときの現在のページは、%sである", async (pathname, current) => {
    // Given
    nav.pathname = pathname;

    // When
    await show({ teams: TWO });

    // Then
    expect(joinLink()).toBeInTheDocument();
    expect(
      screen
        .queryAllByRole("link", { current: "page" })
        .map((link) => link.textContent),
    ).toEqual(current);
  });

  it("サーバーの描画では、閉じた保存があっても開いた形にし、保存に触れない", () => {
    // Given
    closeBeforeRender();
    const rig = createTeamsRig({ teams: TWO });
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    // When
    const html = renderToString(
      <IntlTestProvider>
        <AppLinkProvider follow={rig.follow}>
          <TeamsProvider
            teams={rig.teams}
            navigation={rig.navigation.pageNavigation}
          >
            <TeamSection onNavigate={() => {}} />
          </TeamsProvider>
        </AppLinkProvider>
      </IntlTestProvider>,
    );

    // Then
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain(JOIN);
    expect(getItem).not.toHaveBeenCalled();
    getItem.mockRestore();
  });
});
