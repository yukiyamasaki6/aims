import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { create } from "qrcode";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  createFakeBrowserInvitation,
  FAKE_ORIGIN,
} from "./browser-invitation-test-helpers";
import { InvitationProvider } from "./invitation-context";
import { InviteDialog } from "./invite-dialog";
import type { InvitePeriods } from "./invite-types";

// QRコードに渡る値を確かめる。符号化の結果は、ライブラリの境界の外である。
vi.mock("qrcode", () => ({ create: vi.fn() }));

const t = translatorFor("invitation");
const sharedText = translatorFor("shared");

const CODE = "0123456789AB";
const SHOWN = "0123-4567-89AB";
const INVITE = { code: CODE, expiresAt: "2026-12-13T02:00:00.000Z" };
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

function show(
  overrides: Partial<Props> = {},
  fake = createFakeBrowserInvitation(),
) {
  const handlers = {
    onClose: vi.fn(),
    onRetry: vi.fn(),
    onIssue: vi.fn(),
    onDelete: vi.fn(),
  };
  const props: Props = {
    title: "招待の見出し",
    description: "招待の説明",
    shareText: "招待の共有文",
    view: { status: "ok", data: INVITE },
    periods: PERIODS,
    pathOf: (code) => `/join?invite=${code}`,
    busy: false,
    failure: null,
    ...handlers,
    ...overrides,
  };
  const element = (next: Props) => (
    <InvitationProvider invitation={fake.invitation}>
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
    expect(dialog.onDelete).not.toHaveBeenCalled();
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
          view={{ status: "ok", data: null }}
          periods={PERIODS}
          pathOf={(code) => code}
          busy={false}
          failure={null}
          onClose={() => {}}
          onRetry={() => {}}
          onIssue={() => {}}
          onDelete={() => {}}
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

    it("読み取り中は、読み込み中の表示にし、コードの発行を出さない", () => {
      // Given

      // When
      show({ view: { status: "loading" } });

      // Then
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
      expect(queryButton(t("issue"))).toBeNull();
      expectNoInvite();
    });

    it.each([
      ["error", "fetchFailed"],
      ["offline", "offline"],
    ] as const)(
      "読み取りが%sなら、その理由と再試行を出し、コードの発行を出さない",
      (status, message) => {
        // Given

        // When
        show({ view: { status } });

        // Then
        expect(screen.getByText(sharedText(message))).toBeInTheDocument();
        expect(button(sharedText("fetchRetry"))).toBeEnabled();
        expect(queryButton(t("issue"))).toBeNull();
        expectNoInvite();
      },
    );

    it("コードが無ければ、発行だけを出し、押すと発行を1回呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show({ view: { status: "ok", data: null } });
      expectNoInvite();

      // When
      await user.click(button(t("issue")));

      // Then
      expect(dialog.onIssue).toHaveBeenCalledExactlyOnceWith(86_400);
      expect(dialog.onDelete).not.toHaveBeenCalled();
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
      expect(dialog.onDelete).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["コードがある", { status: "ok", data: INVITE }, "invalidate"],
      ["コードが無い", { status: "ok", data: null }, "issue"],
    ] as const)(
      "%sときに送っている間は、書き込みの操作を押せない",
      (_name, view, label) => {
        // Given

        // When
        show({ view, busy: true });

        // Then
        expect(button(t(label))).toBeDisabled();
      },
    );

    it("操作の失敗を通知する", () => {
      // Given

      // When
      show({ failure: "操作に失敗しました" });

      // Then
      expect(screen.getByRole("alert")).toHaveTextContent("操作に失敗しました");
    });

    it("コードを表示した後の取り直しに失敗すると、コード・URL・QRコードを消し、再試行は取り直しだけを呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const dialog = show();
      dialog.update({ view: { status: "error" } });
      expectNoInvite();

      // When
      await user.click(button(sharedText("fetchRetry")));

      // Then
      expect(dialog.onRetry).toHaveBeenCalledTimes(1);
      expect(dialog.onIssue).not.toHaveBeenCalled();
      expect(dialog.onDelete).not.toHaveBeenCalled();
    });

    it("Escで閉じる", async () => {
      // Given
      const dialog = show();

      // When
      await userEvent.keyboard("{Escape}");

      // Then
      expect(dialog.onClose).toHaveBeenCalledTimes(1);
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
      show({ view: { status: "ok", data: null } });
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
      const dialog = show({
        view: { status: "ok", data: null },
        periods: periodsWithUnlimited,
      });
      await choosePeriod(user, "hour");

      // When
      dialog.update({ view: { status: "ok", data: INVITE } });
      dialog.update({ view: { status: "ok", data: null } });
      await user.click(button(t("issue")));

      // Then
      expect(
        screen.getByRole("combobox", { name: t("periodLabel") }),
      ).toHaveTextContent(t("period.hour"));
      expect(dialog.onIssue).toHaveBeenCalledExactlyOnceWith(3600);
    });

    it("開き直すと、有効期間は開くときの選択に戻る", async () => {
      // Given
      const user = userEvent.setup();
      const first = show({ view: { status: "ok", data: null } });
      await choosePeriod(user, "hour");
      first.unmount();

      // When
      show({ view: { status: "ok", data: null } });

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
        const dialog = show({
          view: { status: "ok", data: null },
          periods: periodsWithUnlimited,
        });

        // When
        await user.click(
          screen.getByRole("combobox", { name: t("periodLabel") }),
        );
        await user.click(
          await screen.findByRole("option", { name: t(`period.${id}`) }),
        );
        await user.click(button(t("issue")));

        // Then
        expect(dialog.onIssue).toHaveBeenCalledExactlyOnceWith(seconds);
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
      show({ view: { status: "ok", data: { code: CODE, expiresAt } } });

      // Then
      expect(screen.getByText(t("validUntil", { date: shown }))).toBeVisible();
    });

    it("日本時間で年が変わった後は、前の年(日本時間)の期限に年を付ける", () => {
      // Given
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-31T15:30:00.000Z"));

      // When
      show({
        view: {
          status: "ok",
          data: { code: CODE, expiresAt: "2027-01-02T03:00:00.000Z" },
        },
      });

      // Then
      expect(
        screen.getByText(t("validUntil", { date: "1/2 12:00" })),
      ).toBeVisible();
    });

    it("無期限のコードは、期限の代わりに無期限と示す", () => {
      // Given

      // When
      show({ view: { status: "ok", data: { code: CODE, expiresAt: null } } });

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
