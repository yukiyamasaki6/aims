import { describe, expect, it } from "vitest";
import { commFailure, fetchResultOf } from "./fetch-result";

describe("commFailure", () => {
  it("オフラインならoffline、そうでなければ原因を断定しないerrorにする", () => {
    // Given

    // When
    const offline = commFailure(true);
    const error = commFailure(false);

    // Then
    expect(offline).toEqual({ status: "offline" });
    expect(error).toEqual({ status: "error" });
  });
});

describe("fetchResultOf", () => {
  const errorResult = { status: "error" };

  it("okはデータ付きのokにする", () => {
    // Given

    // When
    const ok = fetchResultOf({ status: "ok", data: { id: "a" } }, false);

    // Then
    expect(ok).toEqual({ status: "ok", data: { id: "a" } });
  });

  it("comm-failureは、オフラインならoffline、そうでなければ固定文のerrorにする", () => {
    // Given

    // When
    const offline = fetchResultOf({ status: "comm-failure" }, true);
    const online = fetchResultOf({ status: "comm-failure" }, false);

    // Then
    expect(offline).toEqual({ status: "offline" });
    expect(online).toEqual(errorResult);
  });

  it.each(["auth-rejected", "failed"] as const)(
    "%sは、オフラインかによらず固定文のerrorにする",
    (status) => {
      // Given

      // When
      const online = fetchResultOf({ status }, false);
      const offline = fetchResultOf({ status }, true);

      // Then
      expect(online).toEqual(errorResult);
      expect(offline).toEqual(errorResult);
    },
  );
});
