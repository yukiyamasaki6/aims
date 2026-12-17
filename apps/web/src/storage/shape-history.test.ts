import { afterEach, describe, expect, it } from "vitest";
import {
  createStorage,
  currentVersion,
  type ShapeHistory,
  stepsAfter,
  versionedValueOf,
} from ".";

type ValueHistory<T> = Parameters<typeof versionedValueOf<T>>[1];
type ValueStep = ValueHistory<unknown>["steps"][number];

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("段の選び方", () => {
  // 床10、段11・12・13。段の中の扱いは、段の選び方に関わらない。
  const Stepped: ShapeHistory<"value"> = {
    floor: 10,
    steps: [
      { version: 11, rules: {} },
      { version: 12, rules: {} },
      { version: 13, rules: {} },
    ],
  };
  const FloorOnly: ShapeHistory<"value"> = { floor: 10, steps: [] };

  it("現在の版は、最後の段の版で、段が無ければ床の版である", () => {
    // Given

    // When
    const stepped = currentVersion(Stepped);
    const floorOnly = currentVersion(FloorOnly);

    // Then
    expect(stepped).toBe(13);
    expect(floorOnly).toBe(10);
  });

  it.each([
    ["床より前の版(新規の0)", 0, true, [11, 12, 13]],
    ["床の直前の版", 9, true, [11, 12, 13]],
    ["床の版", 10, false, [11, 12, 13]],
    ["現在の直前の版", 12, false, [13]],
    ["現在の版", 13, false, []],
    ["現在より新しい版", 14, false, []],
  ])(
    "保存の版が%s(%i)なら、作り直すかは%sで、段%jをこの順に選ぶ",
    (_label, storedVersion, rebuild, versions) => {
      // Given

      // When
      const selected = stepsAfter(Stepped, storedVersion);

      // Then
      expect(selected.rebuild).toBe(rebuild);
      expect(selected.steps.map((step) => step.version)).toEqual(versions);
    },
  );
});

describe("版付きの取っ手", () => {
  const Name = "aims:closed-notices";
  // SDKのセッションに似た、登録表に無い名前と、別の`aims:`の名前。
  const Unlisted = "sb-project-auth-token";
  const OtherAims = "aims:local-user-id";

  // 値は文字列。版1の読み方は"bad"を読めないとし、ほかはそのまま値にする。版1の書き方は値をそのまま書く。
  function stringHistory(...steps: ValueStep[]): ValueHistory<string> {
    return {
      floor: 1,
      steps,
      readFirst: (raw) => {
        if (raw === "bad") throw new Error("版1として読めない");
        return raw;
      },
      writeFirst: (value) => value as string,
    };
  }

  // 前の値の末尾に`>版`を足す変換の段。適用した段と順序が値に残る。
  function append(version: number): ValueStep {
    return {
      version,
      rules: {
        value: {
          kind: "convert",
          convert: (previous: string) => `${previous}>${version}`,
        },
      },
    };
  }

  const erase = (version: number): ValueStep => ({
    version,
    rules: { value: { kind: "erase" } },
  });

  const keep = (version: number): ValueStep => ({
    version,
    rules: { value: { kind: "keep" } },
  });

  const handle = () => createStorage().local(Name);

  // 現在の版が表の版の取っ手で、値を書いた後の保存の文字列。
  function writtenWith(history: ValueHistory<string>, value: string): string {
    versionedValueOf(handle(), history).write(value);
    return localStorage.getItem(Name) ?? "";
  }

  describe("読む", () => {
    it("値が無ければ、nullを返す", () => {
      // Given

      // When
      const read = versionedValueOf(handle(), stringHistory(append(2))).read();

      // Then
      expect(read).toBeNull();
    });

    it("版の印の無い値は、版1として読み、版2からの段を順に適用した値を返し、保存を書き換えない", () => {
      // Given
      localStorage.setItem(Name, "v1");

      // When
      const read = versionedValueOf(
        handle(),
        stringHistory(append(2), append(3)),
      ).read();

      // Then
      expect(read).toBe("v1>2>3");
      expect(localStorage.getItem(Name)).toBe("v1");
    });

    it("版の印の無い値は、現在の版が1なら、版1の読み方の値を返す", () => {
      // Given
      localStorage.setItem(Name, "v1");

      // When
      const read = versionedValueOf(handle(), stringHistory()).read();

      // Then
      expect(read).toBe("v1");
    });

    it("現在の版より前の版で書いた値は、その次の段から現在の版までの段だけを適用する", () => {
      // Given
      writtenWith(stringHistory(append(2)), "w");

      // When
      const read = versionedValueOf(
        handle(),
        stringHistory(append(2), append(3), append(4)),
      ).read();

      // Then
      expect(read).toBe("w>3>4");
    });

    it("そのままの段は、前の版の値を変えずに返す", () => {
      // Given
      localStorage.setItem(Name, "v1");

      // When
      const read = versionedValueOf(handle(), stringHistory(keep(2))).read();

      // Then
      expect(read).toBe("v1");
    });

    it("消す段に当たる値は、nullを返し、その名前だけを保存から消し、ほかの名前を変えない", () => {
      // Given
      localStorage.setItem(Name, "v1");
      localStorage.setItem(Unlisted, "session");
      localStorage.setItem(OtherAims, "user-1");

      // When
      const read = versionedValueOf(
        handle(),
        stringHistory(erase(2), append(3)),
      ).read();

      // Then
      expect(read).toBeNull();
      expect(localStorage.getItem(Name)).toBeNull();
      expect(localStorage.getItem(Unlisted)).toBe("session");
      expect(localStorage.getItem(OtherAims)).toBe("user-1");
    });

    it("現在の版より新しい版で書いた値は、nullを返し、保存を消さない", () => {
      // Given
      const stored = writtenWith(stringHistory(append(2), append(3)), "w");

      // When
      const read = versionedValueOf(handle(), stringHistory(append(2))).read();

      // Then
      expect(read).toBeNull();
      expect(localStorage.getItem(Name)).toBe(stored);
    });

    describe("同じ値", () => {
      type Shaped = { n: number; step?: number };

      // 値はオブジェクト(参照を比べるため)。版1はJSONで読み書きし、段2は印を足す。
      const objectHistory: ValueHistory<Shaped> = {
        floor: 1,
        steps: [
          {
            version: 2,
            rules: {
              value: {
                kind: "convert",
                convert: (previous: Shaped) => ({ ...previous, step: 2 }),
              },
            },
          },
        ],
        readFirst: (raw) => JSON.parse(raw),
        writeFirst: (value) => JSON.stringify(value),
      };

      it("保存の文字列が変わらない間は、2回目も同じ参照の値を返す", () => {
        // Given
        localStorage.setItem(Name, JSON.stringify({ n: 1 }));
        const value = versionedValueOf(handle(), objectHistory);
        const first = value.read();

        // When
        const second = value.read();

        // Then
        expect(second).toBe(first);
      });

      it("保存の文字列が変わると、新しい値を、前の値と別の参照で返す", () => {
        // Given
        localStorage.setItem(Name, JSON.stringify({ n: 1 }));
        const value = versionedValueOf(handle(), objectHistory);
        const first = value.read();
        localStorage.setItem(Name, JSON.stringify({ n: 2 }));

        // When
        const changed = value.read();

        // Then
        expect(changed).toEqual({ n: 2, step: 2 });
        expect(changed).not.toBe(first);
      });
    });
  });

  describe("読む: 読めない値", () => {
    it("版1の読み方が読めない値は、nullを返し、保存から消す", () => {
      // Given
      localStorage.setItem(Name, "bad");

      // When
      const read = versionedValueOf(handle(), stringHistory()).read();

      // Then
      expect(read).toBeNull();
      expect(localStorage.getItem(Name)).toBeNull();
    });

    it("変換が投げる値は、nullを返し、保存から消す", () => {
      // Given
      localStorage.setItem(Name, "v1");
      const failing: ValueStep = {
        version: 2,
        rules: {
          value: {
            kind: "convert",
            convert: () => {
              throw new Error("変換できない");
            },
          },
        },
      };

      // When
      const read = versionedValueOf(handle(), stringHistory(failing)).read();

      // Then
      expect(read).toBeNull();
      expect(localStorage.getItem(Name)).toBeNull();
    });
  });

  describe("書く", () => {
    it("現在の版が1なら、版1の書き方の文字列を書く", () => {
      // Given

      // When
      const stored = writtenWith(stringHistory(), "w");

      // Then
      expect(stored).toBe("w");
    });

    it("現在の版が2以上なら、版1の書き方と違う文字列を書き、同じ表で読むと書いた値のまま返す", () => {
      // Given
      const history = stringHistory(append(2));

      // When
      const stored = writtenWith(history, "w");
      const read = versionedValueOf(handle(), history).read();

      // Then
      expect(stored).not.toBe("w");
      expect(read).toBe("w");
    });
  });
});
