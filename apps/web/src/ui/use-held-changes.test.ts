import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useHeldChanges } from "./use-held-changes";

// サーバーの値。参照が替わることが、新しい取得の到着を表す。
type Source = { value: string };

function setup() {
  return renderHook(
    ({ source }: { source: Source }) => useHeldChanges<string>(source),
    { initialProps: { source: { value: "初期" } } },
  );
}

type Held = ReturnType<typeof setup>;

// 変更を足して送る。返り値で、応答(効いたか)を返せる。
function hold(rendered: Held, change: string) {
  const reply = Promise.withResolvers<boolean>();
  const send = vi.fn(() => reply.promise);
  act(() => {
    rendered.result.current.hold(change, send);
  });
  return {
    send,
    respond: (applied: boolean) => act(async () => reply.resolve(applied)),
  };
}

// 内容が同じで参照の違う、新しい取得を届ける。
const receive = (rendered: Held) =>
  rendered.rerender({ source: { value: "初期" } });

describe("useHeldChanges", () => {
  describe("hold", () => {
    it("応答の前に2件足すと、それぞれを1回送り、送った順の2件を持つ", () => {
      // Given
      const rendered = setup();

      // When
      const first = hold(rendered, "1件目");
      const second = hold(rendered, "2件目");

      // Then
      expect(first.send).toHaveBeenCalledTimes(1);
      expect(second.send).toHaveBeenCalledTimes(1);
      expect(rendered.result.current.changes).toEqual(["1件目", "2件目"]);
    });

    it("同じ値の2件のうち1件が効かないと、その1件だけを外す", async () => {
      // Given
      const rendered = setup();
      const first = hold(rendered, "同じ");
      hold(rendered, "同じ");

      // When
      await first.respond(false);

      // Then
      expect(rendered.result.current.changes).toEqual(["同じ"]);
    });
  });

  describe("sourceの交代", () => {
    it("効いた変更は、sourceが同じ参照の再描画では残る", async () => {
      // Given
      const source = { value: "初期" };
      const rendered = setup();
      rendered.rerender({ source });
      const sent = hold(rendered, "変更");
      await sent.respond(true);

      // When
      rendered.rerender({ source });

      // Then
      expect(rendered.result.current.changes).toEqual(["変更"]);
    });

    it("内容が同じでも参照が替わると、応答済みの変更だけを外し、応答待ちは残す", async () => {
      // Given
      const rendered = setup();
      const first = hold(rendered, "応答済み");
      hold(rendered, "応答待ち");
      await first.respond(true);

      // When
      receive(rendered);

      // Then
      expect(rendered.result.current.changes).toEqual(["応答待ち"]);
    });

    it("応答待ちのまま替わった後に効くと残り、次の交代で外れる", async () => {
      // Given
      const rendered = setup();
      const sent = hold(rendered, "変更");
      receive(rendered);
      await sent.respond(true);
      const afterReply = rendered.result.current.changes;

      // When
      receive(rendered);

      // Then
      expect(afterReply).toEqual(["変更"]);
      expect(rendered.result.current.changes).toEqual([]);
    });
  });
});
