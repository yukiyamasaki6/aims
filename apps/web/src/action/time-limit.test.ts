import { describe, expect, it } from "vitest";
import { createManualClock } from "@/signals/signals-test-helpers";
import { FETCH_TIMEOUT_MS } from ".";
import { TIMED_OUT, withTimeLimit } from "./time-limit";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  await flush();
  return done;
}

describe("withTimeLimit", () => {
  it("上限より前に終われば、その値を返し、時計を取り消す", async () => {
    // Given
    const clock = createManualClock();

    // When
    const value = await withTimeLimit(clock, Promise.resolve("v"));

    // Then
    expect(value).toBe("v");
    expect(clock.pendingCount()).toBe(0);
  });

  it("FETCH_TIMEOUT_MSが来ればTIMED_OUTを返す。その1ms前は返さない", async () => {
    // Given
    const clock = createManualClock();
    const waiting = withTimeLimit(clock, new Promise<never>(() => {}));

    // When
    await clock.advanceAsync(FETCH_TIMEOUT_MS - 1);
    const beforeDeadline = await settled(waiting);
    await clock.advanceAsync(1);

    // Then
    expect(beforeDeadline).toBe(false);
    expect(await waiting).toBe(TIMED_OUT);
  });

  it("約束が拒否されれば、拒否をそのまま伝え、時計を取り消す", async () => {
    // Given
    const clock = createManualClock();
    const failure = new Error("boom");

    // When
    const outcome = withTimeLimit(clock, Promise.reject(failure));

    // Then
    await expect(outcome).rejects.toBe(failure);
    expect(clock.pendingCount()).toBe(0);
  });
});
