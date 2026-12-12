import { describe, expect, it, vi } from "vitest";
import { createProfileRig, PROFILE_FAILED } from "./profile-test-helpers";

describe("createProfile", () => {
  describe("loadUserName", () => {
    it("本人のusersの行の名前を、1回の問い合わせで読む", async () => {
      // Given
      const rig = createProfileRig("佐藤");

      // When
      const result = await rig.profile.loadUserName();

      // Then
      expect(result).toEqual({ status: "ok", data: "佐藤", userId: "user-1" });
      expect(rig.select).toHaveBeenCalledExactlyOnceWith({
        table: "users",
        columns: "name",
        filters: [{ op: "eq", column: "id", value: "user-1" }],
        single: "maybe",
      });
      expect(rig.update).not.toHaveBeenCalled();
    });

    it.each([
      ["名前を決めていない行", { name: null }],
      ["行が無い", null],
    ])("%sは、nullを返す", async (_name, row) => {
      // Given
      const rig = createProfileRig();
      rig.select.mockResolvedValue({
        data: row,
        error: null,
        status: 200,
      } as never);

      // When
      const result = await rig.profile.loadUserName();

      // Then
      expect(result).toEqual({ status: "ok", data: null, userId: "user-1" });
    });

    it.each(["error", "offline"] as const)(
      "読み込みが%sで終われば、その結果にする",
      async (status) => {
        // Given
        const rig = createProfileRig();
        if (status === "error") {
          rig.select.mockResolvedValue(PROFILE_FAILED as never);
        } else {
          rig.select.mockImplementation(rig.offlineReply as never);
        }

        // When
        const result = await rig.profile.loadUserName();

        // Then
        expect(result).toEqual({ status });
      },
    );
  });

  describe("changeUserName", () => {
    it("本人のusersの行の名前を1回で更新し、成功を購読へ知らせる", async () => {
      // Given
      const rig = createProfileRig();
      const listener = vi.fn();
      rig.profile.onUserNameChanged(listener);

      // When
      const result = await rig.profile.changeUserName("鈴木");

      // Then
      expect(result.status).toBe("ok");
      expect(rig.update).toHaveBeenCalledExactlyOnceWith({
        table: "users",
        values: { name: "鈴木" },
        filters: [{ op: "eq", column: "id", value: "user-1" }],
      });
      expect(listener).toHaveBeenCalledExactlyOnceWith("鈴木");
    });

    it.each(["error", "offline"] as const)(
      "更新が%sで終われば、その結果にして、知らせない",
      async (status) => {
        // Given
        const rig = createProfileRig();
        const listener = vi.fn();
        rig.profile.onUserNameChanged(listener);
        if (status === "error") {
          rig.update.mockResolvedValue(PROFILE_FAILED);
        } else {
          rig.update.mockImplementation(rig.offlineReply);
        }

        // When
        const result = await rig.profile.changeUserName("鈴木");

        // Then
        expect(result).toEqual({ status });
        expect(listener).not.toHaveBeenCalled();
      },
    );

    it("購読をやめた後は、知らせない", async () => {
      // Given
      const rig = createProfileRig();
      const listener = vi.fn();
      const stop = rig.profile.onUserNameChanged(listener);
      stop();

      // When
      await rig.profile.changeUserName("鈴木");

      // Then
      expect(listener).not.toHaveBeenCalled();
    });
  });
});
