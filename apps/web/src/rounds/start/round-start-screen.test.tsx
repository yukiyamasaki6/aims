import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createContentFetcher } from "@/action";
import { createFakeSignedInReader } from "@/action/signed-in-reader-test-helpers";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { roundPath } from "@/routes";
import type { DbResponse } from "@/server";
import { AppLinkTestProvider } from "@/shell/app-link-test-helpers";
import { createFakePageNavigation } from "@/shell/fake-page-navigation-test-helpers";
import { createStorage } from "@/storage";
import { RoundRecordsProvider } from "../ledger";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import {
  createRecordsHarness,
  startRecords,
  USER,
} from "../ledger/round-records-test-helpers";
import { createReference, ReferenceProvider } from "../reference";
import type { PresetRecord } from "../rules";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { SheetReadingProvider } from "../sheet-reading";
import { createFakeSheetReading } from "../sheet-reading/sheet-reading-test-helpers";
import { createRoundStart } from "./round-start";
import { RoundStartProvider } from "./round-start-context";
import { RoundStartScreen } from "./round-start-screen";

const t = translatorFor("rounds");
const sharedText = translatorFor("shared");

const A1 = "a1000000-0000-0000-0000-000000000001";

const ok = (data: unknown): DbResponse => ({ data, error: null, status: 200 });
const failed: DbResponse = {
  data: null,
  error: { message: "fetch failed" },
  status: 500,
};

// 取得したプリセットの行。所有者が自分なら個人、nullなら公式になる。
function presetRecord(
  id: string,
  ownerId: string | null,
  overrides: Partial<PresetRecord> = {},
): PresetRecord {
  return {
    id,
    name: id,
    format: "outdoor",
    bow_type: "recurve",
    owner_id: ownerId,
    created_at: "2026-09-01T00:00:00Z",
    preset_distances: [
      {
        id: `${id}-distance`,
        position_key: "a",
        distance: 70,
        is_marked: true,
        total_ends: 6,
        arrows_per_end: 6,
        target_face_id: A1,
        target_faces: seedTargetFace("A1"),
      },
    ],
    ...overrides,
  };
}

const MINE = presetRecord("自分の練習", USER);
const OFFICIAL = presetRecord("70mラウンド", null, {
  format: "indoor",
  bow_type: "compound",
  preset_distances: [
    {
      id: "official-b",
      position_key: "b",
      distance: 50,
      is_marked: true,
      total_ends: 12,
      arrows_per_end: 3,
      target_face_id: A1,
      target_faces: seedTargetFace("A1"),
    },
    {
      id: "official-a",
      position_key: "a",
      distance: 70,
      is_marked: true,
      total_ends: 6,
      arrows_per_end: 6,
      target_face_id: A1,
      target_faces: seedTargetFace("A1"),
    },
  ],
});

// テストが応答を届ける時点を決める、プリセットの取得と削除。
function controllable() {
  let pending: ((response: DbResponse) => void)[] = [];
  return {
    handle: () =>
      new Promise<DbResponse>((resolve) => {
        pending.push(resolve);
      }),
    respond(response: DbResponse) {
      const next = pending;
      pending = [];
      for (const resolve of next) resolve(response);
    },
    waiting: () => pending.length,
  };
}

beforeEach(async () => {
  await resetIndexedDb();
  localStorage.clear();
});

// 記録の持ち主(実物)、的とプリセットの写し(実物。データベースの接続は偽物)、開始の手続き(実物。移動は偽物)の文脈で、開始の画面を作る。
async function createScreen(
  options: { offline?: boolean; saved?: PresetRecord[] } = {},
) {
  const ledger = createRecordsHarness();
  await startRecords(ledger.records);
  const presets = controllable();
  const deletion = controllable();
  const select = vi.fn(presets.handle);
  const remove = vi.fn(deletion.handle);
  const content = createContentFetcher({
    sessionReader: createFakeSignedInReader().sessionReader,
    connectivity: ledger.connectivity,
    clock: ledger.clock,
  });
  const reference = createReference({
    storage: createStorage(),
    identity: { read: () => USER },
    content,
    database: { select, delete: remove } as unknown as Parameters<
      typeof createReference
    >[0]["database"],
    connectivity: ledger.connectivity,
  });
  if (options.saved) {
    // 前に開始の画面を出したときに、写しを残した。
    const seeding = reference.presets.fetch();
    await waitFor(() => expect(presets.waiting()).toBe(1));
    presets.respond(ok(options.saved));
    await seeding;
    select.mockClear();
  }
  if (options.offline) ledger.connectivity.goOffline();
  const navigation = createFakePageNavigation();
  const roundStart = createRoundStart({
    records: ledger.records,
    clock: ledger.clock,
    pageNavigation: navigation.pageNavigation,
  });
  const element = (
    <IntlTestProvider>
      <AppLinkTestProvider>
        <RoundRecordsProvider records={ledger.records}>
          <ReferenceProvider reference={reference}>
            <RoundStartProvider start={roundStart}>
              <SheetReadingProvider reading={createFakeSheetReading()}>
                <RoundStartScreen />
              </SheetReadingProvider>
            </RoundStartProvider>
          </ReferenceProvider>
        </RoundRecordsProvider>
      </AppLinkTestProvider>
    </IntlTestProvider>
  );
  return { element, ledger, presets, deletion, select, remove, navigation };
}

async function renderScreen(
  options: { offline?: boolean; saved?: PresetRecord[] } = {},
) {
  const { element, ...screenParts } = await createScreen(options);
  const user = userEvent.setup();
  render(element);
  return { ...screenParts, user };
}

// 取得に応答し、一覧が描かれるまで待つ。応答の行の名前で待つ。
async function respondPresets(
  presets: ReturnType<typeof controllable>,
  rows: PresetRecord[] = [MINE, OFFICIAL],
) {
  await waitFor(() => expect(presets.waiting()).toBe(1));
  presets.respond(ok(rows));
  await screen.findByRole("button", { name: rows[0].name });
}

function startButton() {
  return screen.getByTestId("round-start-button");
}

function blankBaleButton() {
  return screen.getByRole("button", { name: t("startBlankBale") });
}

function presetButton(name: string) {
  return screen.getByRole("button", { name });
}

describe("RoundStartScreen", () => {
  describe("枠", () => {
    it("ヘッダーに現在地の見出しがある", async () => {
      // Given
      // When
      await renderScreen();

      // Then
      expect(
        screen.getByRole("heading", { level: 1, name: t("newRoundTitle") }),
      ).toBeInTheDocument();
    });
  });

  describe("取得の状態", () => {
    it("取得中は、プリセットの見出しと行を出さず、その場所を読み込み中の表示にして、2つの開始ボタンは押せる", async () => {
      // Given
      // When
      await renderScreen();

      // Then
      expect(screen.getByTestId("waiting-spinner")).toBeInTheDocument();
      expect(screen.queryByText(t("presetPersonal"))).toBeNull();
      expect(screen.queryByText(t("presetGlobal"))).toBeNull();
      expect(screen.queryByTestId("round-preset-button")).toBeNull();
      expect(startButton()).toBeEnabled();
      expect(blankBaleButton()).toBeEnabled();
      expect(startButton()).toHaveTextContent(t("startWithoutPreset"));
    });

    it("通信できず写しも無ければ、通信できない旨と再試行を表示し、開始ボタンでプリセット無しで開始できる", async () => {
      // Given
      const { ledger, navigation, user } = await renderScreen({
        offline: true,
      });
      await screen.findByText(sharedText("offline"));

      // When
      await user.click(startButton());

      // Then
      expect(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      ).toBeInTheDocument();
      const [round] = ledger.records.list()?.inProgress ?? [];
      expect(round.distances).toEqual([]);
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(
        roundPath(round.id),
      );
    });

    it("取得に失敗して写しも無ければ、失敗と再試行を表示し、取り直す間は失敗の文を残し、取り直したプリセットを表示する", async () => {
      // Given
      const { presets, select, user } = await renderScreen();
      await waitFor(() => expect(presets.waiting()).toBe(1));
      presets.respond(failed);
      await screen.findByText(sharedText("fetchFailed"));

      // When
      await user.click(
        screen.getByRole("button", { name: sharedText("fetchRetry") }),
      );
      expect(screen.getByText(sharedText("fetchFailed"))).toBeInTheDocument();
      await respondPresets(presets);

      // Then
      expect(select).toHaveBeenCalledTimes(2);
      expect(presetButton(MINE.name)).toBeInTheDocument();
      expect(presetButton(OFFICIAL.name)).toBeInTheDocument();
    });
  });

  describe("端末の写し", () => {
    const savedOnly = presetRecord("写しだけの公式", null);

    it("取得が終わる前から、写しの一覧を表示する", async () => {
      // Given
      // When
      await renderScreen({ saved: [MINE, savedOnly] });

      // Then
      expect(await screen.findByText(savedOnly.name)).toBeInTheDocument();
      expect(presetButton(MINE.name)).toBeInTheDocument();
    });

    it("事前描画では、写しがあっても読まずに描く(静的な枠と最初の描画を一致させる)", async () => {
      // Given
      const { element } = await createScreen({ saved: [MINE] });

      // When
      const html = renderToString(element);

      // Then
      expect(html).not.toContain(MINE.name);
    });

    it("取得できたら、取得の結果に置き換わり、写しにだけあったプリセットは消える", async () => {
      // Given
      const { presets } = await renderScreen({ saved: [MINE, savedOnly] });
      await screen.findByText(savedOnly.name);

      // When
      await waitFor(() => expect(presets.waiting()).toBe(1));
      presets.respond(ok([MINE, OFFICIAL]));

      // Then
      expect(await screen.findByText(OFFICIAL.name)).toBeInTheDocument();
      expect(screen.queryByText(savedOnly.name)).not.toBeInTheDocument();
    });

    it("取得に失敗しても写しが残り、失敗も再試行も出さない", async () => {
      // Given
      const { presets } = await renderScreen({ saved: [MINE] });
      await screen.findByText(MINE.name);

      // When
      await waitFor(() => expect(presets.waiting()).toBe(1));
      await act(async () => presets.respond(failed));

      // Then
      expect(presetButton(MINE.name)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: sharedText("fetchRetry") }),
      ).not.toBeInTheDocument();
    });

    it("オフラインでも、写しのプリセットを選んで開始できる", async () => {
      // Given
      const { ledger, navigation, user } = await renderScreen({
        saved: [MINE],
        offline: true,
      });
      await user.click(await screen.findByRole("button", { name: MINE.name }));

      // When
      await user.click(startButton());

      // Then
      const [round] = ledger.records.list()?.inProgress ?? [];
      expect(round.distances.map((d) => d.distance)).toEqual([70]);
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(
        roundPath(round.id),
      );
    });

    it("オフラインで写しを出している間に通信が戻ると、取り直して一覧を置き換える", async () => {
      // Given
      const { ledger, presets, select } = await renderScreen({
        saved: [MINE],
        offline: true,
      });
      await screen.findByText(MINE.name);

      // When
      ledger.connectivity.goOnline();
      await waitFor(() => expect(presets.waiting()).toBe(1));
      presets.respond(ok([OFFICIAL]));

      // Then
      expect(await screen.findByText(OFFICIAL.name)).toBeInTheDocument();
      expect(screen.queryByText(MINE.name)).not.toBeInTheDocument();
      expect(select).toHaveBeenCalledOnce();
    });
  });

  describe("プリセットの選択", () => {
    it("一覧を出した直後は選んでおらず、開始ボタンは「プリセット無しで開始」", async () => {
      // Given
      const { presets } = await renderScreen();

      // When
      await respondPresets(presets);

      // Then
      expect(presetButton(MINE.name)).toHaveAttribute("aria-pressed", "false");
      expect(startButton()).toHaveTextContent(t("startWithoutPreset"));
    });

    it("個人プリセットが無ければ、個人プリセットの欄に案内を表示する", async () => {
      // Given
      const { presets } = await renderScreen();

      // When
      await respondPresets(presets, [OFFICIAL]);

      // Then
      expect(
        screen.getByTestId("personal-preset-placeholder"),
      ).toHaveTextContent(t("presetPersonalEmpty"));
    });

    it("押すと選ばれ、開始ボタンの文がそのプリセット名になる。公式も選べる", async () => {
      // Given
      const { presets, user } = await renderScreen();
      await respondPresets(presets);

      // When
      await user.click(presetButton(OFFICIAL.name));

      // Then
      expect(presetButton(OFFICIAL.name)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(startButton()).toHaveTextContent(
        t("startWithPreset", { name: OFFICIAL.name }),
      );
    });

    it("選んでいるプリセットをもう一度押すと選択を解き、別のプリセットを押すとそちらへ移る", async () => {
      // Given
      const { presets, user } = await renderScreen();
      await respondPresets(presets);
      await user.click(presetButton(MINE.name));

      // When
      await user.click(presetButton(OFFICIAL.name));
      const moved = startButton().textContent;
      await user.click(presetButton(OFFICIAL.name));

      // Then
      expect(moved).toBe(t("startWithPreset", { name: OFFICIAL.name }));
      expect(startButton()).toHaveTextContent(t("startWithoutPreset"));
    });

    it("選んだプリセットの種別・弓種と、位置の順の距離構成を展開して表示し、展開の部分を押しても選択を解く", async () => {
      // Given
      const { presets, user } = await renderScreen();
      await respondPresets(presets);
      await user.click(presetButton(OFFICIAL.name));
      const shown = screen.getByTestId("round-preset-format-bow-type");
      const expanded = shown.closest("button");
      const text = expanded?.textContent ?? "";

      // When
      if (expanded) await user.click(expanded);

      // Then
      expect(shown).toHaveTextContent(
        t("formatBowType", { format: "インドア", bowType: "コンパウンド" }),
      );
      expect(text.indexOf("70m")).toBeLessThan(text.indexOf("50m"));
      expect(text).toContain(
        t("distanceEnds", { arrowsPerEnd: "3", totalEnds: "12" }),
      );
      expect(
        screen.queryByTestId("round-preset-format-bow-type"),
      ).not.toBeInTheDocument();
    });
  });

  describe("プリセットのメニュー", () => {
    it("個人プリセットにだけメニューのボタンを出す", async () => {
      // Given
      const { presets } = await renderScreen();

      // When
      await respondPresets(presets);

      // Then
      const menus = screen.getAllByTestId("round-preset-menu-trigger");
      expect(menus).toHaveLength(1);
      expect(menus[0]).toHaveAccessibleName(t("presetMenuLabel"));
    });
  });

  describe("開始ボタン", () => {
    it("選んだプリセットの構成でラウンドを作らせ、その詳細へ移る", async () => {
      // Given
      const { ledger, navigation, presets, user } = await renderScreen();
      await respondPresets(presets);
      await user.click(presetButton(OFFICIAL.name));

      // When
      await user.click(startButton());

      // Then
      const [round] = ledger.records.list()?.inProgress ?? [];
      expect(round).toMatchObject({ format: "indoor", bowType: "compound" });
      expect(round.distances).toHaveLength(2);
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(
        roundPath(round.id),
      );
    });

    it("移る間は2つのボタンを押せず、移らないと決まるとまた押せる", async () => {
      // Given
      const { navigation, user } = await renderScreen();
      const moving = Promise.withResolvers<boolean>();
      navigation.go.mockReturnValue(moving.promise);
      await user.click(startButton());
      expect(startButton()).toBeDisabled();
      expect(blankBaleButton()).toBeDisabled();

      // When
      await act(async () => moving.resolve(false));

      // Then
      expect(startButton()).toBeEnabled();
      expect(blankBaleButton()).toBeEnabled();
    });

    it("押した後は押せない表示のままにし、もう一度押しても開始は1回だけ", async () => {
      // Given
      const { ledger, navigation, user } = await renderScreen();
      await user.click(startButton());

      // When
      await user.click(startButton());

      // Then
      expect(startButton()).toBeDisabled();
      expect(ledger.records.list()?.inProgress).toHaveLength(1);
      expect(navigation.go).toHaveBeenCalledOnce();
    });
  });

  describe("射数のみ記録のボタン", () => {
    it("押すと、近射を作らせ、その詳細へ移る", async () => {
      // Given
      const { ledger, navigation, user } = await renderScreen();

      // When
      await user.click(blankBaleButton());

      // Then
      const [round] = ledger.records.list()?.inProgress ?? [];
      expect(round).toMatchObject({ mode: "blank_bale", arrowCount: 0 });
      expect(navigation.go).toHaveBeenCalledExactlyOnceWith(
        roundPath(round.id),
      );
    });
  });

  describe("個人プリセットの削除", () => {
    async function openDeleteConfirm() {
      const rendered = await renderScreen();
      await respondPresets(rendered.presets);
      await rendered.user.click(presetButton(MINE.name));
      await rendered.user.click(
        screen.getByTestId("round-preset-menu-trigger"),
      );
      await rendered.user.click(
        await screen.findByTestId("round-preset-delete"),
      );
      return { ...rendered, dialog: await screen.findByRole("dialog") };
    }

    it("確認は名前を引用し、確定すると結果が出るまで確認を閉じず、削除できたら一覧から除いて選択を解く", async () => {
      // Given
      const { deletion, remove, user, dialog } = await openDeleteConfirm();

      // When
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmDelete"),
        }),
      );
      const whileBusy = screen.queryByRole("dialog");
      deletion.respond(ok(null));

      // Then
      expect(dialog).toHaveTextContent(
        t("presetDeleteConfirm", { name: MINE.name }),
      );
      expect(whileBusy).toBeInTheDocument();
      expect(remove).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(
        screen.queryByRole("button", { name: MINE.name }),
      ).not.toBeInTheDocument();
      expect(startButton()).toHaveTextContent(t("startWithoutPreset"));
    });

    it("取りやめると、削除せず、一覧に残す", async () => {
      // Given
      const { remove, user, dialog } = await openDeleteConfirm();

      // When
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmCancel"),
        }),
      );

      // Then
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(remove).not.toHaveBeenCalled();
      expect(presetButton(MINE.name)).toBeInTheDocument();
    });

    it("失敗したら、確認を開いたまま失敗を示し、一覧から除かない。閉じて開き直すと失敗の表示は消えている", async () => {
      // Given
      const { deletion, user, dialog } = await openDeleteConfirm();
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmDelete"),
        }),
      );
      deletion.respond(failed);
      await within(dialog).findByText(t("presetDeleteFailed"));

      // When
      await user.click(
        within(dialog).getByRole("button", {
          name: sharedText("confirmCancel"),
        }),
      );
      await user.click(screen.getByTestId("round-preset-menu-trigger"));
      await user.click(await screen.findByTestId("round-preset-delete"));

      // Then
      const reopened = await screen.findByRole("dialog");
      expect(
        within(reopened).queryByText(t("presetDeleteFailed")),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: MINE.name, hidden: true }),
      ).toBeInTheDocument();
    });
  });
});
