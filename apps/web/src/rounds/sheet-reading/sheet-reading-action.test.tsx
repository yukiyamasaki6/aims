import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { createSheetOrigins } from "./sheet-origins";
import type { SheetReading, SheetReadResult } from "./sheet-reading";
import { useSheetReadingAction } from "./sheet-reading-action";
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

function Harness({
  start,
}: {
  start: (read: SheetRead, onCreated: (id: string) => void) => Promise<boolean>;
}) {
  const { button, notice } = useSheetReadingAction({
    start,
    pollMilliseconds: 5,
  });
  return (
    <>
      {button}
      {notice}
    </>
  );
}

function setup(options: {
  support?: boolean;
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
    support: async () => options.support ?? true,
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
        <Harness start={start} />
      </SheetReadingProvider>
    </IntlTestProvider>,
  );
  return { read, record, start, requestPreparation, warmUp, release };
}

const photo = () => new File(["x"], "sheet.jpg", { type: "image/jpeg" });

const CAMERA = t("sheetReadCamera");

describe("SheetReadingAction", () => {
  it("開くと部品の取得を求め、準備中の間はカメラのボタンを出さず、準備が終わると出す", async () => {
    // Given
    const { requestPreparation } = setup({ versions: [null, null, "v1"] });

    // When
    const preparing = screen.queryByRole("button", { name: CAMERA });

    // Then
    expect(preparing).not.toBeInTheDocument();
    await waitFor(() => expect(requestPreparation).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: CAMERA })).toBeEnabled();
  });

  it("押すと、その場で撮影する入力(カメラ)を開く", async () => {
    // Given
    setup({});
    const button = await screen.findByRole("button", { name: CAMERA });
    const camera = screen.getByTestId("sheet-camera-input");
    const library = screen.getByTestId("sheet-photo-input");
    const cameraClick = vi.spyOn(camera as HTMLInputElement, "click");
    const libraryClick = vi.spyOn(library as HTMLInputElement, "click");

    // When
    await userEvent.click(button);

    // Then
    expect(camera).toHaveAttribute("capture", "environment");
    expect(cameraClick).toHaveBeenCalledOnce();
    expect(libraryClick).not.toHaveBeenCalled();
  });

  it("長押しすると、端末の写真を選ぶ入力を開き、撮影は開かない", async () => {
    // Given
    setup({});
    const button = await screen.findByRole("button", { name: CAMERA });
    const camera = screen.getByTestId("sheet-camera-input");
    const library = screen.getByTestId("sheet-photo-input");
    const cameraClick = vi.spyOn(camera as HTMLInputElement, "click");
    const libraryClick = vi.spyOn(library as HTMLInputElement, "click");
    vi.useFakeTimers({ toFake: ["Date"] });

    // When
    fireEvent.pointerDown(button);
    vi.setSystemTime(Date.now() + 700);
    fireEvent.pointerUp(button);
    fireEvent.click(button);
    vi.useRealTimers();

    // Then
    expect(library).not.toHaveAttribute("capture");
    expect(libraryClick).toHaveBeenCalledOnce();
    expect(cameraClick).not.toHaveBeenCalled();
  });

  it("写真を撮る(選ぶ)と読み、読めた距離でラウンドを始め、作ったラウンドの出所に部品の版を残す", async () => {
    // Given
    const { read, start, record } = setup({});
    await screen.findByRole("button", { name: CAMERA });

    // When
    await userEvent.upload(screen.getByTestId("sheet-camera-input"), photo());

    // Then
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(read).toHaveBeenCalledOnce();
    expect(start.mock.calls[0][0]).toEqual(READ);
    expect(record).toHaveBeenCalledWith("round-1", "v1");
  });

  it("端末の写真を選んだときも、同じように読む", async () => {
    // Given
    const { read } = setup({});
    await screen.findByRole("button", { name: CAMERA });

    // When
    await userEvent.upload(screen.getByTestId("sheet-photo-input"), photo());

    // Then
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
  });

  it("矢が読めなかったときは、ラウンドを始めず、そのことを伝える", async () => {
    // Given
    const { start } = setup({ result: { kind: "nothing" } });
    await screen.findByRole("button", { name: CAMERA });

    // When
    await userEvent.upload(screen.getByTestId("sheet-camera-input"), photo());

    // Then
    expect(await screen.findByText(t("sheetReadNothing"))).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("読み取りが失敗したときは、ラウンドを始めず、失敗を伝える", async () => {
    // Given
    const { start } = setup({ result: new Error("boom") });
    await screen.findByRole("button", { name: CAMERA });

    // When
    await userEvent.upload(screen.getByTestId("sheet-camera-input"), photo());

    // Then
    expect(await screen.findByText(t("sheetReadFailed"))).toBeInTheDocument();
    expect(start).not.toHaveBeenCalled();
  });

  it("準備が終わったら、認識の用意を先に済ませ、画面を離れたら手放す", async () => {
    // Given
    const { warmUp, release } = setup({});

    // When
    await screen.findByRole("button", { name: CAMERA });
    cleanup();

    // Then
    expect(warmUp).toHaveBeenCalled();
    expect(release).toHaveBeenCalled();
  });

  it("WebGPUを使えない端末では、カメラのボタンも案内も出さない", async () => {
    // Given
    const { warmUp } = setup({ support: false });

    // When
    await new Promise((resolve) => setTimeout(resolve, 30));

    // Then
    expect(
      screen.queryByRole("button", { name: CAMERA }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(warmUp).not.toHaveBeenCalled();
  });
});
