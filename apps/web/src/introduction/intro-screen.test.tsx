import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { INSTALL_PROMPT_SCRIPT, IntroScreen } from ".";

// スクリプトは`window`を購読するため、テストごとに実行すると重なる。ファイルごとに1回だけ実行する。
beforeAll(() => {
  new Function(INSTALL_PROMPT_SCRIPT)();
});

// 保管を空にする。設計の捨てる規則(`appinstalled`)による公開の方法で、内部に依存しない。
afterEach(() => {
  cleanup();
  window.dispatchEvent(new Event("appinstalled"));
  window.history.replaceState(null, "", "/");
});

function installButtons() {
  return screen.getAllByRole("button", {
    name: translatorFor("introduction")("installButton"),
  });
}

async function pressFirstInstall() {
  await userEvent.click(installButtons()[0] as HTMLElement);
}

type Outcome = "accepted" | "dismissed";

// ブラウザの`beforeinstallprompt`のイベントの偽物。
// 実ブラウザと同じく、`userChoice`は、`prompt()`を経ても経なくても、テストが`settle`で明示したときだけ決まる。
function fakeInstallPromptEvent() {
  let resolveChoice: (choice: { outcome: Outcome; platform: string }) => void =
    () => {};
  const userChoice = new Promise<{ outcome: Outcome; platform: string }>(
    (resolve) => {
      resolveChoice = resolve;
    },
  );
  const event = Object.assign(
    new Event("beforeinstallprompt", { cancelable: true }),
    { prompt: vi.fn(() => userChoice), userChoice },
  );
  return {
    event,
    prompt: event.prompt,
    settle: (outcome: Outcome) => resolveChoice({ outcome, platform: "web" }),
  };
}

function notifyInstallPrompt(
  fake: ReturnType<typeof fakeInstallPromptEvent>,
): void {
  window.dispatchEvent(fake.event);
}

describe("IntroScreen", () => {
  it("オフラインの項目を除く各項目は、閉じた詳細を持ち、その要約の名前に項目の見出しを含む", () => {
    // Given
    const t = translatorFor("introduction");

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const offline = screen.getByRole("heading", { name: t("offlineTitle") });
    const cards = screen
      .getAllByRole("article")
      .filter((card) => !card.contains(offline));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const title = within(card).getByRole("heading", { level: 2 }).textContent;
      const details = card.querySelector("details") as HTMLDetailsElement;
      expect(details, title).not.toHaveAttribute("open");
      const summary = details.querySelector("summary") as HTMLElement;
      expect(summary, title).toHaveAccessibleName(
        expect.stringContaining(title),
      );
      for (const line of details.querySelectorAll("ul > li")) {
        expect(line, title).not.toBeVisible();
      }
    }
  });

  it("各項目の図は装飾として支援技術から隠す", () => {
    // Given

    // When
    render(<IntroScreen />, { wrapper: IntlTestProvider });

    // Then
    const cards = screen.getAllByRole("article");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      const figures = card.querySelectorAll("svg");
      expect(figures.length).toBeGreaterThan(0);
      for (const figure of figures) {
        expect(figure).toHaveAttribute("aria-hidden", "true");
      }
    }
  });

  describe("アプリをインストール", () => {
    it("サインイン画面でイベントを知らされても既定の動きを止めて保管し、紹介画面のボタンはその確認を出す(全ての画面で止める)", async () => {
      // Given
      window.history.replaceState(null, "", "/signin");
      const fake = fakeInstallPromptEvent();
      notifyInstallPrompt(fake);
      render(<IntroScreen />, { wrapper: IntlTestProvider });

      // When
      await pressFirstInstall();

      // Then
      expect(fake.event.defaultPrevented).toBe(true);
      expect(fake.prompt).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("画面を描いた後に知らされたイベントも、押した時点の保管で確認を出す", async () => {
      // Given
      render(<IntroScreen />, { wrapper: IntlTestProvider });
      const fake = fakeInstallPromptEvent();
      notifyInstallPrompt(fake);

      // When
      await pressFirstInstall();

      // Then
      expect(fake.prompt).toHaveBeenCalledTimes(1);
    });

    it("ボタンを経ずにブラウザの案内で答えた後は、確認を出さず手順のダイアログを開く", async () => {
      // Given
      const fake = fakeInstallPromptEvent();
      notifyInstallPrompt(fake);
      await act(async () => {
        fake.settle("dismissed");
      });
      render(<IntroScreen />, { wrapper: IntlTestProvider });

      // When
      await pressFirstInstall();

      // Then
      expect(fake.prompt).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("appinstalledが届いた後は、確認を出さず手順のダイアログを開く", async () => {
      // Given
      const fake = fakeInstallPromptEvent();
      notifyInstallPrompt(fake);
      window.dispatchEvent(new Event("appinstalled"));
      render(<IntroScreen />, { wrapper: IntlTestProvider });

      // When
      await pressFirstInstall();

      // Then
      expect(fake.prompt).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("古いイベントの答えが決まっても、新しいイベントは捨てず、新しい方で確認を出す", async () => {
      // Given
      const old = fakeInstallPromptEvent();
      const latest = fakeInstallPromptEvent();
      notifyInstallPrompt(old);
      notifyInstallPrompt(latest);
      await act(async () => {
        old.settle("dismissed");
      });
      render(<IntroScreen />, { wrapper: IntlTestProvider });

      // When
      await pressFirstInstall();

      // Then
      expect(latest.prompt).toHaveBeenCalledTimes(1);
    });
  });
});
