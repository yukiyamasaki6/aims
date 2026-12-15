import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { create } from "qrcode";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  createFakeBrowserInvitation,
  FAKE_ORIGIN,
} from "./browser-invitation-test-helpers";
import { InvitationProvider } from "./invitation-context";
import { InviteDialog } from "./invite-dialog";
import type { InviteCode, InvitePeriods } from "./invite-types";

// QRコードに渡る値を確かめる。符号化の結果は、ライブラリの境界の外である。
vi.mock("qrcode", () => ({ create: vi.fn() }));

const t = translatorFor("invitation");
const sharedText = translatorFor("shared");

const CODE = "0123456789AB";
const SHOWN = "0123-4567-89AB";
const INVITE = { code: CODE, expiresAt: "2099-12-13T02:00:00.000Z" };
const ISSUED = { code: "ZYXWVUTSRQPN", expiresAt: "2099-12-14T02:00:00.000Z" };
const PERIODS: InvitePeriods = {
  options: [
    { id: "hour", seconds: 3600 },
    { id: "day", seconds: 86_400 },
  ],
  initialId: "day",
};
const URL_OF_INVITE = `${FAKE_ORIGIN}/join?invite=${CODE}`;

type Props = ComponentProps<typeof InviteDialog>;

beforeEach(() => {
  vi.mocked(create).mockReset();
  vi.mocked(create).mockReturnValue({
    modules: { size: 1, get: () => 1 },
  } as unknown as ReturnType<typeof create>);
});

afterEach(() => {
  vi.useRealTimers();
});

const issued = (): Promise<FetchResult<InviteCode>> =>
  Promise.resolve({ status: "ok", data: ISSUED });
const invalidated = (): Promise<FetchResult<unknown>> =>
  Promise.resolve({ status: "ok", data: null });

function show(
  overrides: Partial<Props> = {},
  fake = createFakeBrowserInvitation(),
) {
  const handlers = {
    onClose: vi.fn(),
    onChanged: vi.fn(),
    issue: vi.fn<Props["issue"]>(issued),
    invalidate: vi.fn<Props["invalidate"]>(invalidated),
  };
  const props: Props = {
    title: "招待の見出し",
    description: "招待の説明",
    shareText: "招待の共有文",
    invite: INVITE,
    periods: PERIODS,
    pathOf: (code) => `/join?invite=${code}`,
    ...handlers,
    ...overrides,
  };
  const element = (next: Props) => (
    <InvitationProvider
      invitation={fake.invitation}
      navigation={fake.navigation}
    >
      <InviteDialog {...next} />
    </InvitationProvider>
  );
  const rendered = render(element(props), { wrapper: IntlTestProvider });
  return {
    ...fake,
    ...handlers,
    unmount: rendered.unmount,
    update: (next: Partial<Props>) =>
      rendered.rerender(element({ ...props, ...next })),
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const codeButton = () => screen.getByTestId("invite-code");
const qr = () => screen.queryByRole("img", { name: t("qrLabel") });

// 招待を扱う操作と表示が、どれも無い。
function expectNoInvite() {
  expect(screen.queryByTestId("invite-code")).toBeNull();
  expect(screen.queryByText(SHOWN)).toBeNull();
  expect(qr()).toBeNull();
  expect(queryButton(t("shareLink"))).toBeNull();
  expect(queryButton(t("invalidate"))).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
}

describe("InviteDialog", () => {
  it("Escで、閉じる指示を出し、無効化しない", async () => {
    // Given
    const dialog = show();

    // When
    await userEvent.keyboard("{Escape}");

    // Then
    expect(dialog.onClose).toHaveBeenCalledTimes(1);
    expect(dialog.invalidate).not.toHaveBeenCalled();
  });

  it("招待の受け渡しの機能を渡していなければ、描けない", () => {
    // Given
    vi.spyOn(console, "error").mockImplementation(() => {});

    // When
    const draw = () =>
      render(
        <InviteDialog
          title="招待の見出し"
          description="招待の説明"
          shareText="招待の共有文"
          invite={null}
          periods={PERIODS}
          pathOf={(code) => code}
          issue={issued}
          invalidate={invalidated}
          onChanged={() => {}}
          onClose={() => {}}
        />,
        { wrapper: IntlTestProvider },
      );

    // Then
    expect(draw).toThrow("InvitationProvider");
  });

  describe("招待コードの状態", () => {
    it("参加した人にできることを示す", () => {
      // Given

      // When
      show();

      // Then
      expect(
        screen.getByRole("dialog", { name: "招待の見出し" }),
      ).toBeVisible();
      expect(screen.getByText("招待の説明")).toBeInTheDocument();
    });

    it("コードが無ければ、発行だけを出し、押すと発行を1回呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show({ invite: null });
      expectNoInvite();

      // When
      await user.click(button(t("issue")));

      // Then
      expect(dialog.issue).toHaveBeenCalledExactlyOnceWith(86_400);
      expect(dialog.invalidate).not.toHaveBeenCalled();
    });

    it("コードがあれば、区切ったコード、QRコード、共有、無効化を出し、QRコードは招待のURLを表す", () => {
      // Given

      // When
      show();

      // Then
      expect(codeButton()).toHaveTextContent(SHOWN);
      expect(qr()).toBeInTheDocument();
      expect(vi.mocked(create).mock.calls[0]?.[0]).toBe(URL_OF_INVITE);
      expect(button(t("shareLink"))).toBeEnabled();
      expect(button(t("invalidate"))).toBeEnabled();
      expect(queryButton(t("issue"))).toBeNull();
    });

    it("コードを押すと区切ったコードを写し、共有はQRコードと同じURLを渡し、無効化を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show();

      // When
      await user.click(codeButton());
      await user.click(button(t("shareLink")));
      await user.click(button(t("invalidate")));

      // Then
      expect(dialog.copy).toHaveBeenCalledExactlyOnceWith(SHOWN);
      expect(dialog.share).toHaveBeenCalledExactlyOnceWith({
        text: "招待の共有文",
        url: URL_OF_INVITE,
      });
      expect(dialog.invalidate).toHaveBeenCalledTimes(1);
    });

    it("説明は、改行ごとの別の段落で示す", () => {
      // Given

      // When
      show({ description: "1つ目の説明\n2つ目の説明" });

      // Then
      expect(screen.getByText("1つ目の説明")).toBeInTheDocument();
      expect(screen.getByText("2つ目の説明")).toBeInTheDocument();
    });

    it("期限が過ぎた端末のコードは、コードが無いものとして発行を出す", () => {
      // Given
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-13T02:00:00.000Z"));

      // When
      show({
        invite: { code: CODE, expiresAt: "2026-12-13T02:00:00.000Z" },
      });

      // Then
      expectNoInvite();
      expect(button(t("issue"))).toBeEnabled();
    });

    it("期限の直前のコードは、まだ表示する", () => {
      // Given
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-13T01:59:59.999Z"));

      // When
      show({
        invite: { code: CODE, expiresAt: "2026-12-13T02:00:00.000Z" },
      });

      // Then
      expect(codeButton()).toHaveTextContent(SHOWN);
    });
  });

  describe("発行と無効化", () => {
    it("発行は応答のコードを示し、呼び出し側へ知らせ、送っている間は書き込みを押せない", async () => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<FetchResult<InviteCode>>();
      const dialog = show({ invite: null, issue: () => reply.promise });

      // When
      await user.click(button(t("issue")));

      // Then
      expect(button(t("issue"))).toBeDisabled();
      expect(dialog.onChanged).not.toHaveBeenCalled();

      // When
      await act(async () => reply.resolve({ status: "ok", data: ISSUED }));

      // Then
      expect(codeButton()).toHaveTextContent("ZYXW-VUTS-RQPN");
      expect(dialog.onChanged).toHaveBeenCalledTimes(1);
    });

    it("発行の後に呼び出し側の値が変わると、応答から決めた表示を捨てて新しい値を示す", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show({ invite: null });
      await user.click(button(t("issue")));

      // When
      dialog.update({ invite: INVITE });

      // Then
      expect(codeButton()).toHaveTextContent(SHOWN);
    });

    it("無効化は発行の表示に戻し、呼び出し側へ知らせ、送っている間は押せない", async () => {
      // Given
      const user = userEvent.setup();
      const reply = Promise.withResolvers<FetchResult<unknown>>();
      const dialog = show({ invalidate: () => reply.promise });

      // When
      await user.click(button(t("invalidate")));

      // Then
      expect(button(t("invalidate"))).toBeDisabled();

      // When
      await act(async () => reply.resolve({ status: "ok", data: null }));

      // Then
      expectNoInvite();
      expect(button(t("issue"))).toBeEnabled();
      expect(dialog.onChanged).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["offline", "offline"],
      ["error", "failed"],
    ] as const)(
      "発行が%sなら、理由を示し、表示を変えず、知らせずに、もう一度押せる",
      async (status, message) => {
        // Given
        const user = userEvent.setup();
        const issue = vi.fn<Props["issue"]>(async () => ({ status }));
        const dialog = show({ invite: null, issue });

        // When
        await user.click(button(t("issue")));

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(
          message === "offline" ? sharedText("offline") : t("issueFailed"),
        );
        expect(button(t("issue"))).toBeEnabled();
        expect(dialog.onChanged).not.toHaveBeenCalled();

        // When
        await user.click(button(t("issue")));

        // Then
        expect(issue).toHaveBeenCalledTimes(2);
      },
    );

    it.each([
      ["offline", "offline"],
      ["error", "failed"],
    ] as const)(
      "無効化が%sなら、理由を示し、コードを残し、知らせない",
      async (status, message) => {
        // Given
        const user = userEvent.setup();
        const dialog = show({ invalidate: async () => ({ status }) });

        // When
        await user.click(button(t("invalidate")));

        // Then
        expect(screen.getByRole("alert")).toHaveTextContent(
          message === "offline" ? sharedText("offline") : t("invalidateFailed"),
        );
        expect(codeButton()).toHaveTextContent(SHOWN);
        expect(dialog.onChanged).not.toHaveBeenCalled();
      },
    );

    it("次の操作を始めると、前の失敗を消す", async () => {
      // Given
      const user = userEvent.setup();
      const replies: FetchResult<InviteCode>[] = [
        { status: "error" },
        { status: "ok", data: ISSUED },
      ];
      show({ invite: null, issue: async () => replies.shift() as never });
      await user.click(button(t("issue")));
      expect(screen.getByRole("alert")).toBeInTheDocument();

      // When
      await user.click(button(t("issue")));

      // Then
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("有効期間と期限の表示", () => {
    const periodsWithUnlimited: InvitePeriods = {
      options: [...PERIODS.options, { id: "unlimited", seconds: null }],
      initialId: "unlimited",
    };

    it("有効期間の選択欄は、選択肢の表示名を出し、最初は開くときの選択を示す", async () => {
      // Given
      const user = userEvent.setup();
      show({ invite: null });
      const select = screen.getByRole("combobox", { name: t("periodLabel") });

      // When
      await user.click(select);

      // Then
      expect(select).toHaveTextContent(t("period.day"));
      expect(await screen.findAllByRole("option")).toHaveLength(2);
      expect(
        screen.getByRole("option", { name: t("period.hour") }),
      ).toBeInTheDocument();
    });

    const choosePeriod = async (
      user: ReturnType<typeof userEvent.setup>,
      id: "hour" | "day" | "unlimited",
    ) => {
      await user.click(
        screen.getByRole("combobox", { name: t("periodLabel") }),
      );
      await user.click(
        await screen.findByRole("option", { name: t(`period.${id}`) }),
      );
    };

    it("選んだ有効期間は、発行して無効化した後も、ダイアログを閉じるまで保つ", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show({ invite: null, periods: periodsWithUnlimited });
      await choosePeriod(user, "hour");

      // When
      await user.click(button(t("issue")));
      await user.click(button(t("invalidate")));

      // Then
      expect(
        screen.getByRole("combobox", { name: t("periodLabel") }),
      ).toHaveTextContent(t("period.hour"));
      await user.click(button(t("issue")));
      expect(dialog.issue).toHaveBeenNthCalledWith(1, 3600);
      expect(dialog.issue).toHaveBeenNthCalledWith(2, 3600);
    });

    it("開き直すと、有効期間は開くときの選択に戻る", async () => {
      // Given
      const user = userEvent.setup();
      const first = show({ invite: null });
      await choosePeriod(user, "hour");
      first.unmount();

      // When
      show({ invite: null });

      // Then
      expect(
        screen.getByRole("combobox", { name: t("periodLabel") }),
      ).toHaveTextContent(t("period.day"));
    });

    it.each([
      ["hour", 3600],
      ["unlimited", null],
    ] as const)(
      "選んだ有効期間%sの秒数(%s)を発行に渡す",
      async (id, seconds) => {
        // Given
        const user = userEvent.setup();
        const dialog = show({ invite: null, periods: periodsWithUnlimited });

        // When
        await user.click(
          screen.getByRole("combobox", { name: t("periodLabel") }),
        );
        await user.click(
          await screen.findByRole("option", { name: t(`period.${id}`) }),
        );
        await user.click(button(t("issue")));

        // Then
        expect(dialog.issue).toHaveBeenCalledExactlyOnceWith(seconds);
      },
    );

    it.each([
      [
        "今年の期限は年を付けず、日本時間のM/D H:mmで示す",
        "2026-12-13T02:00:00.000Z",
        "12/13 11:00",
      ],
      ["分は2桁、時は0時台を0で示す", "2026-12-12T15:05:00.000Z", "12/13 0:05"],
      [
        "日本時間で年が変わる期限は、UTCでは今年でも年を付ける",
        "2026-12-31T15:00:00.000Z",
        "2027/1/1 0:00",
      ],
      [
        "日本時間でまだ今年の期限は、UTCでは翌年でも年を付けない",
        "2026-12-31T14:59:00.000Z",
        "12/31 23:59",
      ],
      [
        "今年でない期限は年を付ける",
        "2027-03-04T03:00:00.000Z",
        "2027/3/4 12:00",
      ],
    ] as const)("%s", (_name, expiresAt, shown) => {
      // Given
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-12T03:00:00.000Z"));

      // When
      show({ invite: { code: CODE, expiresAt } });

      // Then
      expect(screen.getByText(t("validUntil", { date: shown }))).toBeVisible();
    });

    it("日本時間で年が変わった後は、前の年(日本時間)の期限に年を付ける", () => {
      // Given
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-31T15:30:00.000Z"));

      // When
      show({ invite: { code: CODE, expiresAt: "2027-01-02T03:00:00.000Z" } });

      // Then
      expect(
        screen.getByText(t("validUntil", { date: "1/2 12:00" })),
      ).toBeVisible();
    });

    it("無期限のコードは、期限の代わりに無期限と示す", () => {
      // Given

      // When
      show({ invite: { code: CODE, expiresAt: null } });

      // Then
      expect(screen.getByText(t("period.unlimited"))).toBeVisible();
      expect(screen.queryByText(/まで有効/)).toBeNull();
    });
  });

  describe("招待リンクの共有", () => {
    it("共有の機能があれば、共有文とURLを共有に渡し、写さない", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show();

      // When
      await user.click(button(t("shareLink")));

      // Then
      expect(dialog.share).toHaveBeenCalledExactlyOnceWith({
        text: "招待の共有文",
        url: URL_OF_INVITE,
      });
      expect(dialog.copy).not.toHaveBeenCalled();
    });

    it("共有の機能が無ければ、URLを写す", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show({}, createFakeBrowserInvitation({ canShare: false }));

      // When
      await user.click(button(t("shareLink")));

      // Then
      expect(dialog.copy).toHaveBeenCalledExactlyOnceWith(URL_OF_INVITE);
      expect(dialog.share).not.toHaveBeenCalled();
    });

    it("写せなかったら、成功の印を出さない", async () => {
      // Given
      const user = userEvent.setup();
      const fake = createFakeBrowserInvitation();
      fake.copy.mockResolvedValue(false);
      show({}, fake);

      // When
      await user.click(codeButton());

      // Then
      expect(fake.copy).toHaveBeenCalledTimes(1);
      expect(codeButton().querySelector(".lucide-check")).toBeNull();
    });

    it.each([
      ["招待コード", () => codeButton()],
      ["招待リンク", () => button(t("shareLink"))],
    ])("%sを写せたら、成功の印を一時的に出す", async (_name, target) => {
      // Given
      vi.useFakeTimers();
      show({}, createFakeBrowserInvitation({ canShare: false }));
      const copied = () => target().querySelector(".lucide-check");

      // When
      await act(async () => {
        fireEvent.click(target());
      });
      const shown = copied();
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });

      // Then
      expect(shown).not.toBeNull();
      expect(copied()).toBeNull();
    });
  });
});
