import { describe, expect, it } from "vitest";
import type { DbResponse } from "@/server";
import { createProfileRig, PROFILE_FAILED } from "./profile-test-helpers";

describe("createProfile", () => {
  describe("refresh", () => {
    it("本人のusersの行の名前を、1回の問い合わせで読む", async () => {
      // Given
      const rig = createProfileRig("佐藤");

      // When
      const result = await rig.profile.refresh();

      // Then
      expect(result).toEqual({ status: "ok", data: "佐藤", userId: "user-1" });
      expect(rig.select).toHaveBeenCalledExactlyOnceWith({
        table: "users",
        columns: "name",
        filters: [{ op: "eq", column: "id", value: "user-1" }],
        single: "maybe",
      });
      expect(rig.update).not.toHaveBeenCalled();
      expect(rig.store.read()).toBe("佐藤");
    });

    it("名前を決めていなければ、端末の写しをnullにして、確かめた印にする", async () => {
      // Given
      const rig = createProfileRig(null);

      // When
      await rig.profile.refresh();

      // Then
      expect(rig.store.read()).toBeNull();
    });

    it("読み込みの間に名前を変えていたら、古い結果で端末の写しを戻さない", async () => {
      // Given
      const rig = createProfileRig("佐藤");
      const stale = Promise.withResolvers<DbResponse>();
      rig.select.mockReturnValueOnce(stale.promise);
      const loading = rig.profile.refresh();
      await rig.profile.changeUserName("鈴木");

      // When
      stale.resolve({ data: { name: "佐藤" }, error: null, status: 200 });
      await loading;

      // Then
      expect(rig.store.read()).toBe("鈴木");
    });

    it("端末の記録が別の利用者のものなら、読んだ名前を書かない", async () => {
      // Given
      const rig = createProfileRig("佐藤", "山田", "user-2");

      // When
      await rig.profile.refresh();

      // Then
      expect(rig.store.read()).toBe("山田");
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
      const result = await rig.profile.refresh();

      // Then
      expect(result).toEqual({ status: "ok", data: null, userId: "user-1" });
    });

    it.each(["error", "offline"] as const)(
      "読み込みが%sで終われば、その結果にして、端末の写しを変えない",
      async (status) => {
        // Given
        const rig = createProfileRig("佐藤", "古い名前");
        if (status === "error") {
          rig.select.mockResolvedValue(PROFILE_FAILED as never);
        } else {
          rig.select.mockImplementation(rig.offlineReply as never);
        }

        // When
        const result = await rig.profile.refresh();

        // Then
        expect(result).toEqual({ status });
        expect(rig.store.read()).toBe("古い名前");
      },
    );
  });

  describe("changeUserName", () => {
    it("端末の記録が別の利用者のものなら、変えた名前を書かない", async () => {
      // Given
      const rig = createProfileRig("佐藤", "山田", "user-2");

      // When
      await rig.profile.changeUserName("鈴木");

      // Then
      expect(rig.store.read()).toBe("山田");
    });

    it("本人のusersの行の名前を1回で更新し、端末の写しに書く", async () => {
      // Given
      const rig = createProfileRig();

      // When
      const result = await rig.profile.changeUserName("鈴木");

      // Then
      expect(result.status).toBe("ok");
      expect(rig.update).toHaveBeenCalledExactlyOnceWith({
        table: "users",
        values: { name: "鈴木" },
        filters: [{ op: "eq", column: "id", value: "user-1" }],
      });
      expect(rig.store.read()).toBe("鈴木");
    });

    it.each(["error", "offline"] as const)(
      "更新が%sで終われば、その結果にして、端末の写しを変えない",
      async (status) => {
        // Given
        const rig = createProfileRig("佐藤", "佐藤");
        if (status === "error") {
          rig.update.mockResolvedValue(PROFILE_FAILED);
        } else {
          rig.update.mockImplementation(rig.offlineReply);
        }

        // When
        const result = await rig.profile.changeUserName("鈴木");

        // Then
        expect(result).toEqual({ status });
        expect(rig.store.read()).toBe("佐藤");
      },
    );
  });
});
