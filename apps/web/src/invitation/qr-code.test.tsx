import { render, screen } from "@testing-library/react";
import { create } from "qrcode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { QrCode } from "./qr-code";

// 符号化はライブラリの境界とし、渡す値と、結果の描き方だけを確かめる。
vi.mock("qrcode", () => ({ create: vi.fn() }));

const t = translatorFor("invitation");

// 指定のマス(行・列)だけが黒い、2×2の符号化の結果。
const encoded = (row: number, column: number) =>
  ({
    modules: {
      size: 2,
      get: (r: number, c: number) => (r === row && c === column ? 1 : 0),
    },
  }) as unknown as ReturnType<typeof create>;

const FIRST = "https://aims.test/rounds/join?invite=0123456789AB";
const SECOND = "https://aims.test/rounds/join?invite=ABCDEFGHJKMN";

const drawn = () =>
  screen.getByRole("img", { name: t("qrLabel") }).querySelector("path");

const show = (url: string) =>
  render(<QrCode url={url} />, { wrapper: IntlTestProvider });

beforeEach(() => {
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation((url) =>
    url === FIRST ? encoded(0, 1) : encoded(1, 0),
  );
});

describe("QrCode", () => {
  it("招待のURLをそのまま符号化し、結果をQRコードの画像にする", () => {
    // Given

    // When
    show(FIRST);

    // Then
    expect(vi.mocked(create).mock.calls.map((call) => call[0])).toEqual([
      FIRST,
    ]);
    expect(drawn()).toHaveAttribute("d", "M1 0h1v1h-1z");
  });

  it("URLが変わると、新しいURLの符号化の画像にする", () => {
    // Given
    const { rerender } = show(FIRST);

    // When
    rerender(<QrCode url={SECOND} />);

    // Then
    expect(vi.mocked(create).mock.lastCall?.[0]).toBe(SECOND);
    expect(drawn()).toHaveAttribute("d", "M0 1h1v1h-1z");
  });
});
