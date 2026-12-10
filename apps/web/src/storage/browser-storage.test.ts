import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStorage, referenceName } from ".";
import { STORAGE_REGISTRY } from "./registry";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("登録表", () => {
  it("端末に残る名前の全てを、置き場・持ち主・利用者の分け方・退会での扱いとともに持つ(名前と置き場は配布済みの端末と同じ)", () => {
    // Given
    const rows = STORAGE_REGISTRY.map(
      ({ key, places, owner, userScope, onEraseUser }) => ({
        key,
        places,
        owner,
        userScope,
        onEraseUser,
      }),
    );

    // When

    // Then
    expect(rows).toEqual([
      {
        key: "aims-sync",
        places: ["indexedDB"],
        owner: "rounds/ledger",
        userScope: "row",
        onEraseUser: "erase",
      },
      {
        key: "aims:reference:<kind>:<userId>",
        places: ["localStorage"],
        owner: "rounds/reference",
        userScope: "name",
        onEraseUser: "erase",
      },
      {
        key: "aims:account-summary",
        places: ["localStorage"],
        owner: "session",
        userScope: "value",
        onEraseUser: "keep",
      },
      {
        key: "aims:local-user-id",
        places: ["localStorage"],
        owner: "session",
        userScope: "device",
        onEraseUser: "keep",
      },
      {
        key: "aims:history-view",
        places: ["sessionStorage"],
        owner: "history",
        userScope: "value",
        onEraseUser: "keep",
      },
      {
        key: "aims:closed-notices",
        places: ["localStorage", "sessionStorage"],
        owner: "content",
        userScope: "shared",
        onEraseUser: "keep",
      },
    ]);
  });

  it("的とプリセットの写しの名前は、種類と利用者IDを含む", () => {
    // Given

    // When
    const presets = referenceName("presets", "user-1");
    const targetFaces = referenceName("target-faces", "user-1");

    // Then
    expect(presets).toBe("aims:reference:presets:user-1");
    expect(targetFaces).toBe("aims:reference:target-faces:user-1");
  });
});

describe("取っ手", () => {
  it.each([
    "aims:account-summary",
    "aims:local-user-id",
    "aims:closed-notices",
    "aims:reference:presets:user-1",
  ] as const)(
    "localの取っ手(%s)は、localStorageの同じ名前に文字列をそのまま読み書きし、消す",
    (name) => {
      // Given
      const handle = createStorage().local(name);

      // When
      const before = handle.read();
      handle.write("value-1");
      const written = localStorage.getItem(name);
      const read = handle.read();
      handle.remove();

      // Then
      expect(before).toBeNull();
      expect(written).toBe("value-1");
      expect(read).toBe("value-1");
      expect(localStorage.getItem(name)).toBeNull();
      expect(sessionStorage.length).toBe(0);
    },
  );

  it.each(["aims:history-view", "aims:closed-notices"] as const)(
    "sessionの取っ手(%s)は、sessionStorageの同じ名前に読み書きし、localStorageに触れない",
    (name) => {
      // Given
      const handle = createStorage().session(name);

      // When
      handle.write("value-1");
      const read = handle.read();

      // Then
      expect(read).toBe("value-1");
      expect(sessionStorage.getItem(name)).toBe("value-1");
      expect(localStorage.length).toBe(0);
    },
  );

  it("配布済みの版が書いた値を、そのまま読む", () => {
    // Given
    localStorage.setItem("aims:local-user-id", "user-1");

    // When
    const read = createStorage().local("aims:local-user-id").read();

    // Then
    expect(read).toBe("user-1");
  });

  it("生成の時点では保存の領域に触れない", () => {
    // Given
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    // When
    const storage = createStorage();
    storage.local("aims:local-user-id");
    storage.session("aims:history-view");

    // Then
    expect(getItem).not.toHaveBeenCalled();
  });

  it("登録表に無い名前と、置き場の違う名前からは、取っ手を作れない(型で止まる)", () => {
    // Given
    const storage = createStorage();

    // When
    const make = () => {
      // @ts-expect-error 登録表に無い名前
      storage.local("aims:unknown");
      // @ts-expect-error 履歴の条件はsessionStorageにだけ残る
      storage.local("aims:history-view");
      // @ts-expect-error 端末の識別はlocalStorageにだけ残る
      storage.session("aims:local-user-id");
      // @ts-expect-error 写しの種類は登録表のものだけ
      storage.local("aims:reference:unknown:user-1");
    };

    // Then
    expect(make).not.toThrow();
  });
});

describe("eraseUser", () => {
  function seedReferences() {
    for (const userId of ["user-1", "user-2"]) {
      localStorage.setItem(`aims:reference:presets:${userId}`, "p");
      localStorage.setItem(`aims:reference:target-faces:${userId}`, "t");
    }
  }

  it("その利用者の的とプリセットの写しを全ての種類で消し、登録された記録の消去を呼び、行ごとの成功を返す", async () => {
    // Given
    seedReferences();
    const storage = createStorage();
    const eraseRecords = vi.fn(async () => {});
    storage.onEraseUser("aims-sync", eraseRecords);

    // When
    const results = await storage.eraseUser("user-1");

    // Then
    expect(results).toEqual([
      { key: "aims-sync", erased: true },
      { key: "aims:reference:<kind>:<userId>", erased: true },
    ]);
    expect(eraseRecords).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(localStorage.getItem("aims:reference:presets:user-1")).toBeNull();
    expect(
      localStorage.getItem("aims:reference:target-faces:user-1"),
    ).toBeNull();
  });

  it("ほかの利用者の写しと、退会で消さない行は消さない", async () => {
    // Given
    seedReferences();
    localStorage.setItem("aims:account-summary", "{}");
    localStorage.setItem("aims:local-user-id", "user-1");
    localStorage.setItem("aims:closed-notices", "[]");
    sessionStorage.setItem("aims:closed-notices", "[]");
    sessionStorage.setItem("aims:history-view", "{}");
    const storage = createStorage();
    storage.onEraseUser("aims-sync", () => {});

    // When
    await storage.eraseUser("user-1");

    // Then
    expect(Object.keys({ ...localStorage }).sort()).toEqual([
      "aims:account-summary",
      "aims:closed-notices",
      "aims:local-user-id",
      "aims:reference:presets:user-2",
      "aims:reference:target-faces:user-2",
    ]);
    expect(Object.keys({ ...sessionStorage }).sort()).toEqual([
      "aims:closed-notices",
      "aims:history-view",
    ]);
  });

  it.each([
    [
      "拒否する",
      async () => {
        throw new Error("blocked");
      },
    ],
    [
      "同期に投げる",
      () => {
        throw new Error("blocked");
      },
    ],
  ])(
    "記録の消去が%sと、その行を失敗として返し、写しの消去は止めず、拒否しない",
    async (_name, erase) => {
      // Given
      seedReferences();
      const storage = createStorage();
      storage.onEraseUser("aims-sync", erase);

      // When
      const results = await storage.eraseUser("user-1");

      // Then
      expect(results).toEqual([
        { key: "aims-sync", erased: false },
        { key: "aims:reference:<kind>:<userId>", erased: true },
      ]);
      expect(localStorage.getItem("aims:reference:presets:user-1")).toBeNull();
    },
  );

  it("写しの消去が失敗すると、その行を失敗として返し、記録の消去は止めない", async () => {
    // Given
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const storage = createStorage();
    const eraseRecords = vi.fn(async () => {});
    storage.onEraseUser("aims-sync", eraseRecords);

    // When
    const results = await storage.eraseUser("user-1");

    // Then
    expect(results).toEqual([
      { key: "aims-sync", erased: true },
      { key: "aims:reference:<kind>:<userId>", erased: false },
    ]);
    expect(eraseRecords).toHaveBeenCalledOnce();
  });

  it("消去の関数が登録されていない行は、失敗した行として返し、ほかの行は消す", async () => {
    // Given
    seedReferences();
    const storage = createStorage();

    // When
    const results = await storage.eraseUser("user-1");

    // Then
    expect(results).toEqual([
      { key: "aims-sync", erased: false },
      { key: "aims:reference:<kind>:<userId>", erased: true },
    ]);
    expect(localStorage.getItem("aims:reference:presets:user-1")).toBeNull();
  });

  it("登録し直すと、後の関数だけを呼ぶ", async () => {
    // Given
    const storage = createStorage();
    const first = vi.fn();
    const second = vi.fn();
    storage.onEraseUser("aims-sync", first);
    storage.onEraseUser("aims-sync", second);

    // When
    await storage.eraseUser("user-1");

    // Then
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});

describe("unregistered", () => {
  it("退会で消す行のうち、消去の関数が登録されていないIndexedDBの行の名前を返し、登録の後は空になる", () => {
    // Given
    const storage = createStorage();

    // When
    const before = storage.unregistered();
    storage.onEraseUser("aims-sync", () => {});
    const after = storage.unregistered();

    // Then
    expect(before).toEqual(["aims-sync"]);
    expect(after).toEqual([]);
  });
});
