import { afterEach, describe, expect, it, vi } from "vitest";
import { createStorage } from "@/storage";
import type { AccountSummary } from "./account-summary";
import { createFakeAuthenticator } from "./fake-authenticator-test-helpers";
import {
  createLocalIdentity,
  SIGNED_IN_ATTRIBUTE,
  SIGNED_IN_MARK_SCRIPT,
} from "./local-identity";

const linked: AccountSummary = {
  userId: "user-1",
  email: "archer@example.test",
  google: { id: "identity-google", email: "archer@gmail.example.test" },
};

// 実物の端末の保存(テスト環境のlocalStorage)と、偽の認証サービスの通知で組む。
function setup() {
  const fake = createFakeAuthenticator();
  const localIdentity = createLocalIdentity({
    storage: createStorage(),
    changes: fake.authenticator,
  });
  return { localIdentity, ...fake };
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute(SIGNED_IN_ATTRIBUTE);
});

describe("端末の識別情報とアカウントの概要の記録(サインインの通知に追従する)", () => {
  it("概要つきのサインインでは、利用者の識別情報を書いた後に概要を書き、配布済みの端末と同じ名前と形で残す", () => {
    // Given
    const { localIdentity, emit } = setup();
    localIdentity.start();
    const order: string[] = [];
    localIdentity.summaries.subscribe(() =>
      order.push(`summary:${localIdentity.read()}`),
    );

    // When
    emit({ kind: "signed-in", userId: "user-1", summary: linked });

    // Then
    expect(order).toEqual(["summary:user-1"]);
    expect(localStorage.getItem("aims:local-user-id")).toBe("user-1");
    expect(
      JSON.parse(localStorage.getItem("aims:account-summary") ?? ""),
    ).toEqual(linked);
    expect(localIdentity.read()).toBe("user-1");
    expect(localIdentity.summaries.read()).toEqual(linked);
  });

  it("概要の記録は、変わらない間は同じ値を返し、書き換えると新しい値を返す", () => {
    // Given
    const { localIdentity, emit } = setup();
    localIdentity.start();
    emit({ kind: "signed-in", userId: "user-1", summary: linked });
    const first = localIdentity.summaries.read();

    // When
    const again = localIdentity.summaries.read();
    localIdentity.summaries.write({ ...linked, google: null });
    const written = localIdentity.summaries.read();

    // Then
    expect(again).toBe(first);
    expect(written).toEqual({ ...linked, google: null });
  });

  it("ユーザー名を持つ概要は、名前の項目の無い書き直し(サインインの通知)で名前を失わず、別の利用者へ引き継がない", () => {
    // Given
    const { localIdentity, emit } = setup();
    localIdentity.start();
    emit({ kind: "signed-in", userId: "user-1", summary: linked });
    localIdentity.summaries.write({ ...linked, userName: "佐藤" });

    // When
    emit({ kind: "signed-in", userId: "user-1", summary: linked });
    const sameUser = localIdentity.summaries.read()?.userName;
    emit({
      kind: "signed-in",
      userId: "user-2",
      summary: { ...linked, userId: "user-2" },
    });

    // Then
    expect(sameUser).toBe("佐藤");
    expect(localIdentity.summaries.read()?.userName).toBeUndefined();
  });

  it("名前を決めていない(null)と記録した概要は、書き直しでもnullのまま残る", () => {
    // Given
    const { localIdentity, emit } = setup();
    localIdentity.start();
    emit({ kind: "signed-in", userId: "user-1", summary: linked });
    localIdentity.summaries.write({ ...linked, userName: null });

    // When
    localIdentity.summaries.write(linked);

    // Then
    expect(localIdentity.summaries.read()?.userName).toBeNull();
  });

  it("signed-outでは、識別情報と概要の記録を消す", () => {
    // Given
    const { localIdentity, emit } = setup();
    localIdentity.start();
    emit({ kind: "signed-in", userId: "user-1", summary: linked });

    // When
    emit({ kind: "signed-out" });

    // Then
    expect(localStorage.getItem("aims:local-user-id")).toBeNull();
    expect(localStorage.getItem("aims:account-summary")).toBeNull();
    expect(localIdentity.read()).toBeNull();
    expect(localIdentity.summaries.read()).toBeNull();
  });
});

describe("端末の識別情報の読み書き", () => {
  it("書いた利用者を読み出せ、nullを書くと消える", () => {
    // Given
    const { localIdentity } = setup();
    localIdentity.write("user-1");
    const written = localIdentity.read();

    // When
    localIdentity.write(null);

    // Then
    expect(written).toBe("user-1");
    expect(localIdentity.read()).toBeNull();
  });

  it("別の取っ手(別のタブ、次の文書)が書いた利用者を読める", () => {
    // Given
    setup().localIdentity.write("user-1");
    const { localIdentity } = setup();

    // When
    const read = localIdentity.read();

    // Then
    expect(read).toBe("user-1");
  });
});

describe("描く前の判定の印", () => {
  it.each([
    ["利用者を書いた", "user-1", true],
    ["nullを書いた", null, false],
  ])(
    "識別情報に%s端末で文書の印のスクリプトを動かすと、<html>の印の有無が識別情報の有無に一致する",
    (_name, userId, marked) => {
      // Given
      const { localIdentity } = setup();
      localIdentity.write("user-0");
      localIdentity.write(userId);

      // When
      new Function(SIGNED_IN_MARK_SCRIPT)();

      // Then
      expect(document.documentElement.hasAttribute(SIGNED_IN_ATTRIBUTE)).toBe(
        marked,
      );
    },
  );
});

describe("アカウントの概要の記録", () => {
  it("記録が無いときは、nullを返す", () => {
    // Given
    const { localIdentity } = setup();
    localIdentity.write("user-1");

    // When
    const read = localIdentity.summaries.read();

    // Then
    expect(read).toBeNull();
  });

  it("記録の利用者が端末の識別情報の利用者と違うときは、nullを返す", () => {
    // Given
    const { localIdentity } = setup();
    localIdentity.write("user-2");

    // When
    localIdentity.summaries.write(linked);

    // Then
    expect(localIdentity.summaries.read()).toBeNull();
  });

  it("記録がJSONでないときは、nullを返し、保存から消す", () => {
    // Given
    const { localIdentity } = setup();
    localIdentity.write("user-1");
    localStorage.setItem("aims:account-summary", "{broken");

    // When
    const read = localIdentity.summaries.read();

    // Then
    expect(read).toBeNull();
    expect(localStorage.getItem("aims:account-summary")).toBeNull();
  });

  it("消去すると、読み出しはnullを返す", () => {
    // Given
    const { localIdentity } = setup();
    localIdentity.write("user-1");
    localIdentity.summaries.write(linked);

    // When
    localIdentity.summaries.clear();

    // Then
    expect(localIdentity.summaries.read()).toBeNull();
  });

  it("書き込みと消去を購読者へ知らせ、解除後は知らせない", () => {
    // Given
    const { summaries } = setup().localIdentity;
    const listener = vi.fn();
    const stop = summaries.subscribe(listener);

    // When
    summaries.write(linked);
    summaries.clear();
    const callsBeforeStop = listener.mock.calls.length;
    stop();
    summaries.write(linked);

    // Then
    expect(callsBeforeStop).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("購読者の1つが解除しても、ほかの購読者には知らせ続ける", () => {
    // Given
    const { summaries } = setup().localIdentity;
    const stopped = vi.fn();
    const kept = vi.fn();
    const stop = summaries.subscribe(stopped);
    summaries.subscribe(kept);

    // When
    stop();
    summaries.write(linked);

    // Then
    expect(stopped).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
  });
});
