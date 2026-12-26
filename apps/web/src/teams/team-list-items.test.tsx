import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { teamPath } from "@/routes";
import { TeamListItems } from "./team-list-items";
import {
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

beforeEach(() => {
  nav.pathname = "/rounds";
});

type Options = NonNullable<Parameters<typeof renderWithTeams>[1]>;
type Arrange = Parameters<typeof renderWithTeams>[2];

const TWO = [
  teamWith("admin", { id: "team-evening", name: "ゆうれん" }),
  teamWith("member", { id: "team-morning", name: "あされん" }),
];

function draw(options: Options = {}, arrange?: Arrange) {
  const onNavigate = vi.fn();
  const rig = renderWithTeams(
    <TeamListItems onNavigate={onNavigate} />,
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

const busy = () => document.querySelectorAll('[aria-busy="true"]');
const retry = () =>
  screen.getByRole("button", { name: sharedText("fetchRetry") });
const queryRetry = () =>
  screen.queryByRole("button", { name: sharedText("fetchRetry") });

describe("TeamListItems", () => {
  it("読み込み中は、骨組みを出し、行のリンクを出さない", async () => {
    // Given
    const arrange: Arrange = ({ reads }) => {
      reads.teams.mockReturnValue(new Promise<never>(() => {}));
    };

    // When
    await show({}, arrange);

    // Then
    expect(busy().length).toBeGreaterThan(0);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("読めたら、名前の順に、各チームの画面へのリンクを出す", async () => {
    // Given

    // When
    await show({ teams: TWO });

    // Then
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "あされん",
      "ゆうれん",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      teamPath("team-morning"),
      teamPath("team-evening"),
    ]);
    expect(busy()).toHaveLength(0);
  });

  it("開いているチームの行だけを、現在のページにする", async () => {
    // Given
    nav.pathname = teamPath("team-evening");

    // When
    await show({ teams: TWO });

    // Then
    expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName(
      "ゆうれん",
    );
  });

  it("所属が無ければ、行、失敗の文言、再試行、骨組みのどれも出さない", async () => {
    // Given
    const none = { teams: [] };

    // When
    await show(none);

    // Then
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(sharedText("offline"))).toBeNull();
    expect(queryRetry()).toBeNull();
    expect(busy()).toHaveLength(0);
  });

  it.each<[string, Arrange, string]>([
    [
      "error",
      ({ reads }) => {
        reads.teams.mockResolvedValue(FAILED);
      },
      sharedText("fetchFailed"),
    ],
    [
      "offline",
      ({ reads, connectivity }) => {
        reads.teams.mockImplementation(offlineReply(connectivity));
      },
      sharedText("offline"),
    ],
  ])(
    "一覧が無いまま%sで失敗すると、失敗の文言と再試行を出し、骨組みを出さない",
    async (_name, arrange, message) => {
      // Given

      // When
      await show({ teams: TWO }, arrange);

      // Then
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(retry()).toBeEnabled();
      expect(busy()).toHaveLength(0);
    },
  );

  it("失敗の後に再試行を押すと、読み直して行を出す", async () => {
    // Given
    const user = userEvent.setup();
    await show({ teams: TWO }, ({ reads }) => {
      reads.teams.mockResolvedValueOnce(FAILED);
    });

    // When
    await user.click(retry());
    await settle();

    // Then
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(queryRetry()).toBeNull();
  });

  it("読めた後の読み直しが失敗すると、前の行を残し、失敗を行より前に出す", async () => {
    // Given
    const rig = await show({ teams: [teamWith("admin")] });
    rig.reads.teams.mockResolvedValueOnce(FAILED);

    // When
    await read(rig);

    // Then
    const row = screen.getByRole("link", { name: "朝練" });
    const failure = screen.getByText(sharedText("fetchFailed"));
    expect(
      failure.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(screen.getByRole("alert")).getByRole("button")).toBe(retry());
  });

  it("行を押すと、画面へ移る項目の押下を1回知らせる", async () => {
    // Given
    const user = userEvent.setup();
    const rig = await show({ teams: [teamWith("admin")] });

    // When
    await user.click(screen.getByRole("link", { name: "朝練" }));

    // Then
    expect(rig.onNavigate).toHaveBeenCalledOnce();
  });
});
