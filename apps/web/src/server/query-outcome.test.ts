import { describe, expect, it } from "vitest";
import { type DbResponse, failureOfResponses } from ".";

const ok: DbResponse = { data: { id: "a" }, error: null, status: 200 };

describe("failureOfResponses", () => {
  it("失敗が無ければundefinedを返す", () => {
    // Given

    // When
    const result = failureOfResponses([ok, ok]);

    // Then
    expect(result).toBeUndefined();
  });

  it.each([
    "TypeError: Failed to fetch",
    "AbortError: signal is aborted without reason",
    "",
  ])(
    "status 0(通信の失敗)は、error.message(%j)によらず、failedにする",
    (message) => {
      // Given

      // When
      const result = failureOfResponses([
        { data: null, error: { message }, status: 0 },
      ]);

      // Then
      expect(result).toEqual({ status: "failed" });
    },
  );

  it.each([
    ["401", { code: undefined, message: "unauthorized" }, 401],
    ["PGRST301(status 400)", { code: "PGRST301" }, 400],
  ])("%sは、auth-rejectedにする", (_name, error, status) => {
    // Given

    // When
    const result = failureOfResponses([{ data: null, error, status }]);

    // Then
    expect(result).toEqual({ status: "auth-rejected" });
  });

  it.each([403, 408, 429, 500, 503])(
    "status %dは、DB内部の文言を持たないfailedにする",
    (status) => {
      // Given

      // When
      const result = failureOfResponses([
        {
          data: null,
          error: { code: "42501", message: "permission denied for table x" },
          status,
        },
      ]);

      // Then
      expect(result).toEqual({ status: "failed" });
    },
  );

  it("複数の応答に失敗があれば、先頭の失敗で決める", () => {
    // Given
    const responses: DbResponse[] = [
      ok,
      { data: null, error: { message: "" }, status: 0 },
      { data: null, error: { code: "PGRST301" }, status: 401 },
    ];

    // When
    const result = failureOfResponses(responses);

    // Then
    expect(result).toEqual({ status: "failed" });
  });
});
