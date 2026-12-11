import { describe, expect, it } from "vitest";
import {
  beginAddGoogle,
  beginGoogleLinkReturn,
  beginRemoveGoogle,
  initialLinkGoogleFlow,
  type LinkGoogleFlow,
  linkGoogleReducer,
} from "./link-google-flow";

const idle = initialLinkGoogleFlow;
const adding: LinkGoogleFlow = { ...idle, pending: "adding" };
const removing: LinkGoogleFlow = { ...idle, pending: "removing" };
const confirming: LinkGoogleFlow = { ...idle, confirming: true };

describe("beginAddGoogle", () => {
  it("初期かつオンラインなら、追加中にして依頼を返し、以前の失敗を消す", () => {
    // Given
    const previous: LinkGoogleFlow = { ...idle, error: "google_auth_failed" };

    // When
    const result = beginAddGoogle(previous, { offline: false });

    // Then
    expect(result.request).toBe(true);
    expect(result.state).toEqual({ ...idle, pending: "adding" });
  });

  it("実行中は、オフラインかどうかによらず、状態を変えず依頼を返さない", () => {
    // Given
    const flows = [adding, removing];

    // When
    const results = flows.flatMap((flow) =>
      [false, true].map((offline) => beginAddGoogle(flow, { offline })),
    );

    // Then
    expect(results.map((result) => result.request)).toEqual(
      Array(4).fill(null),
    );
    expect(results.map((result) => result.state)).toEqual(
      flows.flatMap((flow) => [flow, flow]),
    );
  });

  it("オフラインなら、依頼を返さず、オフラインの理由を載せる", () => {
    // Given
    // When
    const result = beginAddGoogle(idle, { offline: true });

    // Then
    expect(result.request).toBeNull();
    expect(result.state).toEqual({ ...idle, error: "offline" });
  });
});

describe("beginGoogleLinkReturn", () => {
  it("追加中にして依頼を返す", () => {
    // Given
    // When
    const result = beginGoogleLinkReturn(idle);

    // Then
    expect(result.request).toBe(true);
    expect(result.state.pending).toBe("adding");
  });
});

describe("beginRemoveGoogle", () => {
  it("オンラインなら、確認を経て、解除中にして依頼を返す", () => {
    // Given
    // When
    const result = beginRemoveGoogle(confirming, { offline: false });

    // Then
    expect(result.request).toBe(true);
    expect(result.state.pending).toBe("removing");
  });

  it("実行中は、オフラインかどうかによらず、状態を変えず依頼を返さない", () => {
    // Given
    const flows = [adding, removing];

    // When
    const results = flows.flatMap((flow) =>
      [false, true].map((offline) => beginRemoveGoogle(flow, { offline })),
    );

    // Then
    expect(results.map((result) => result.request)).toEqual(
      Array(4).fill(null),
    );
    expect(results.map((result) => result.state)).toEqual(
      flows.flatMap((flow) => [flow, flow]),
    );
  });

  it("オフラインなら、確認を閉じて、依頼を返さずオフラインの理由を載せる", () => {
    // Given
    // When
    const result = beginRemoveGoogle(confirming, { offline: true });

    // Then
    expect(result.request).toBeNull();
    expect(result.state).toMatchObject({
      confirming: false,
      pending: null,
      error: "offline",
    });
  });
});

describe("linkGoogleReducer", () => {
  describe("解除の確認", () => {
    it("実行中でなければ、確認を開き、以前の失敗を消す", () => {
      // Given
      const flow: LinkGoogleFlow = { ...idle, error: "google_unlink_failed" };

      // When
      const next = linkGoogleReducer(flow, { type: "confirmRequested" });

      // Then
      expect(next).toEqual({ ...idle, confirming: true });
    });

    it("実行中なら、確認を開かない", () => {
      // Given
      const flows = [adding, removing];

      // When
      const results = flows.map((flow) =>
        linkGoogleReducer(flow, { type: "confirmRequested" }),
      );

      // Then
      expect(results).toEqual(flows);
    });

    it("確認を取り消すと、確認を閉じて初期へ戻る", () => {
      // Given
      // When
      const next = linkGoogleReducer(confirming, { type: "confirmCancelled" });

      // Then
      expect(next).toEqual(idle);
    });

    it("解除中は、確認を閉じない", () => {
      // Given
      const flow: LinkGoogleFlow = { ...removing, confirming: true };

      // When
      const next = linkGoogleReducer(flow, { type: "confirmCancelled" });

      // Then
      expect(next).toBe(flow);
    });
  });

  describe("事実の反映", () => {
    it("finishedは、失敗を載せ、実行中と確認を解く。失敗は次の開始で消える", () => {
      // Given
      const flow: LinkGoogleFlow = { ...removing, confirming: true };

      // When
      const failed = linkGoogleReducer(flow, {
        type: "finished",
        failure: "google_unlink_failed",
      });
      const restarted = [
        beginAddGoogle(failed, { offline: false }),
        beginRemoveGoogle(failed, { offline: false }),
        beginGoogleLinkReturn(failed),
      ].map((result) => result.state.error);

      // Then
      expect(failed).toEqual({ ...idle, error: "google_unlink_failed" });
      expect(restarted).toEqual([null, null, null]);
    });

    it("restoredは、追加中だけを解く", () => {
      // Given
      // When
      const results = [adding, removing, idle].map((flow) =>
        linkGoogleReducer(flow, { type: "restored" }),
      );

      // Then
      expect(results).toEqual([idle, removing, idle]);
    });
  });
});
