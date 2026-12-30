import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createSheetOrigins } from "./sheet-origins";
import type {
  GpuSupport,
  SheetReading,
  SheetReadResult,
} from "./sheet-reading";
import { SheetReadingAction } from "./sheet-reading-action";
import { SheetReadingProvider } from "./sheet-reading-context";
import type { SheetRead } from "./sheet-round";

const t = translatorFor("rounds");

const READ: SheetRead = {
  arrows: new Array<number>(144).fill(12),
  format: "outdoor",
  bow: "recurve",
  units: [],
  date: null,
};

function setup(options: {
  support?: GpuSupport;
  versions?: (string | null)[];
  result?: SheetReadResult | Error;
}) {
  const versions = [...(options.versions ?? ["v1"])];
  const requestPreparation = vi.fn(async () => {});
  const warmUp = vi.fn(async () => {});
  const release = vi.fn();
  const read = vi.fn(async (): Promise<SheetReadResult> => {
    if (options.result instanceof Error) throw options.result;
    return options.result ?? { kind: "read", read: READ, version: "v1" };
  });
  const record = vi.fn();
  const reading: SheetReading = {
    origins: {
      ...createSheetOrigins({
        storage: {
          local: () => ({ read: () => null, write: vi.fn(), remove: vi.fn() }),
        },
        identity: { read: () => null },
      }),
      record,
    },
    version: async () =>
      versions.length > 1 ? (versions.shift() ?? null) : versions[0],
    support: async () => options.support ?? "fp32",
    requestPreparation,
    warmUp,
    release,
    read,
  };
  const start = vi.fn(async (_d: unknown, onCreated?: (id: string) => void) => {
    onCreated?.("round-1");
    return true;
  });
  render(
    <IntlTestProvider>
      <SheetReadingProvider reading={reading}>
        <SheetReadingAction start={start} pollMilliseconds={5} />
      </SheetReadingProvider>
    </IntlTestProvider>,
  );
  return { read, record, start, requestPreparation, warmUp, release };
}

const photo = () => new File(["x"], "sheet.jpg", { type: "image/jpeg" });

describe("SheetReadingAction", () => {
  it("開くと部品の取得を求め、準備中の間は押せず、準備が終わると押せる", async () => {
    // Given
    const { requestPreparation } = setup({ versions: [null, null, "v1"] });

    // When
    const preparing = screen.getByRole("button", {
      name: t("sheetReadPreparing"),
    });

    // Then
    expect(preparing).toBeDisabled();
    await waitFor(() => expect(requestPreparation).toHaveBeenCalled());
    expect(
      await screen.findByRole("button", { name: t("sheetReadStart") }),
    ).toBeEnabled();
  });

  it("写真を選ぶと読み、読めた距離でラウンドを始め、作ったラウンドの出所に部品の版を残す", async () => {
    // Given
    const { read, start, record } = setup({});
    await screen.findByRole("button", { name: t("sheetReadStart") });

    // When
    await userEvent.upload(screen.getByTestId("sheet-photo-input"), photo());

    // Then
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalledOnce();
    expect(start.mock.calls[0][0]).toEqual(READ);
    expect(record).toHaveBeenCalledWith("round-1", "v1");
  });

  it("矢が読めなかったときは、ラウンドを始めず、そのことを伝える", async () => {
    // Given
    const { start } = setup({ result: { kind: "nothing" } });
    await screen.findByRole("button", { name: t("sheetReadStart") });

    // When
    await userEvent.upload(screen.getByTestId("sheet-photo-input"), photo());

    // Then
    expect(await screen.findByText(t("sheetReadNothing"))).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("読み取りが失敗したときは、ラウンドを始めず、失敗を伝える", async () => {
    // Given
    const { start } = setup({ result: new Error("boom") });
    await screen.findByRole("button", { name: t("sheetReadStart") });

    // When
    await userEvent.upload(screen.getByTestId("sheet-photo-input"), photo());

    // Then
    expect(await screen.findByText(t("sheetReadFailed"))).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("準備が終わったら、認識の用意を先に済ませ、画面を離れたら手放す", async () => {
    // Given
    const { warmUp, release } = setup({});

    // When
    await screen.findByRole("button", { name: t("sheetReadStart") });
    cleanup();

    // Then
    expect(warmUp).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });

  it("WebGPUを使えない端末では、使えないと伝え、部品の取得も求めず、押せない", async () => {
    // Given
    const { requestPreparation } = setup({ support: "none" });

    // When
    const notice = await screen.findByText(t("sheetReadUnsupported"));

    // Then
    expect(notice).toBeInTheDocument();
    expect(requestPreparation).not.toHaveBeenCalled();
    expect(screen.getByTestId("sheet-read-button")).toBeDisabled();
  });
});
