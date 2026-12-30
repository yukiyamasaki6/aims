import { describe, expect, it } from "vitest";
import { createPartsCache } from "./parts-cache";
import { createFakeParts, publish } from "./parts-test-helpers";

const FILES = { "model.onnx": "model-v1", "worker.js": "code-v1" };

function setup() {
  const fake = createFakeParts();
  return { ...fake, parts: createPartsCache(fake.deps) };
}

describe("準備する", () => {
  it("取得し終えるまでは、一覧も部品も返さず、準備中である", async () => {
    // Given
    const { parts } = setup();

    // When
    const manifest = await parts.match("/sheet-reading/manifest.json");

    // Then
    expect(manifest).toBeUndefined();
  });

  it("最新の版の全てのファイルを取得すると、一覧と部品を、取得済みのキャッシュから返す", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);

    // When
    await parts.prepare("a");
    network.files.clear();

    // Then
    const manifest = await parts.match("/sheet-reading/manifest.json");
    expect(await manifest?.json()).toMatchObject({ version: "v1" });
    const model = await parts.match("/sheet-reading/v1/model.onnx");
    expect(await model?.text()).toBe("model-v1");
  });

  it("部品の種類(Content-Type)は、取得したままにして配る", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);

    // When
    await parts.prepare("a");

    // Then
    const worker = await parts.match("/sheet-reading/v1/worker.js");
    expect(worker?.headers.get("Content-Type")).toBe("text/javascript");
  });

  it("同じ版を取得済みなら、ファイルを取得し直さない", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);
    await parts.prepare("a");
    network.requested.length = 0;

    // When
    await parts.prepare("a");

    // Then
    expect(network.requested).toEqual(["/sheet-reading/latest.json"]);
  });

  it("途中で失敗した版は使わず、取得済みの前の版を使い続ける", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);
    await parts.prepare("a");
    await publish(
      network,
      "v2",
      { "model.onnx": "m2", "worker.js": "c2" },
      deps.digest,
    );
    network.failOn.add("/sheet-reading/v2/worker.js");

    // When
    await parts.prepare("a").catch(() => undefined);

    // Then
    const manifest = await parts.match("/sheet-reading/manifest.json");
    expect(await manifest?.json()).toMatchObject({ version: "v1" });
    const model = await parts.match("/sheet-reading/v2/model.onnx");
    expect(model).toBeUndefined();
  });

  it("新しい版を全て取得し終えたら切り替え、古い版のキャッシュを消す", async () => {
    // Given
    const { parts, network, deps, cacheNames } = setup();
    await publish(network, "v1", FILES, deps.digest);
    await parts.prepare("a");
    await publish(
      network,
      "v2",
      { "model.onnx": "m2", "worker.js": "c2" },
      deps.digest,
    );

    // When
    await parts.prepare("a");

    // Then
    const manifest = await parts.match("/sheet-reading/manifest.json");
    expect(await manifest?.json()).toMatchObject({ version: "v2" });
    expect(cacheNames()).toEqual(["sheet-reading-v2"]);
  });

  it("途中で失敗した後の再開では、取得済みのファイルを取得し直さない", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);
    network.failOn.add("/sheet-reading/v1/worker.js");
    await parts.prepare("a").catch(() => undefined);
    network.failOn.clear();
    network.requested.length = 0;

    // When
    await parts.prepare("a");

    // Then
    expect(network.requested).toEqual([
      "/sheet-reading/latest.json",
      "/sheet-reading/v1/worker.js",
    ]);
  });

  it("内容が一覧のハッシュと違うファイルは、取得の失敗にする", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publish(network, "v1", FILES, deps.digest);
    network.files.set("/sheet-reading/v1/model.onnx", "tampered!");

    // When
    const result = await parts.prepare("a").catch(() => "failed");

    // Then
    expect(result).toBe("failed");
    expect(await parts.match("/sheet-reading/manifest.json")).toBeUndefined();
  });
});

describe("組(精度の違い)", () => {
  const Grouped = [
    ["shared.js", "code", undefined],
    ["model-a.onnx", "model-a", "a"],
    ["model-b.onnx", "model-b", "b"],
  ] as const;

  async function publishGrouped(
    network: ReturnType<typeof setup>["network"],
    digest: (b: ArrayBuffer) => Promise<string>,
  ) {
    const files = [];
    for (const [name, body, group] of Grouped) {
      network.files.set(`/sheet-reading/g1/${name}`, body);
      const bytes = new TextEncoder().encode(body);
      files.push({
        name,
        size: bytes.byteLength,
        hash: await digest(bytes.buffer as ArrayBuffer),
        group,
      });
    }
    network.files.set(
      "/sheet-reading/latest.json",
      JSON.stringify({ version: "g1", files }),
    );
  }

  it("選んだ組のファイルと、組のないファイルだけを取得する", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publishGrouped(network, deps.digest);

    // When
    await parts.prepare("b");

    // Then
    expect(network.requested).toEqual([
      "/sheet-reading/latest.json",
      "/sheet-reading/g1/shared.js",
      "/sheet-reading/g1/model-b.onnx",
    ]);
    expect(await parts.match("/sheet-reading/g1/model-a.onnx")).toBeUndefined();
  });

  it("一覧には、取得した組を書く", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publishGrouped(network, deps.digest);

    // When
    await parts.prepare("a");

    // Then
    const manifest = await (
      await parts.match("/sheet-reading/manifest.json")
    )?.json();
    expect(manifest).toMatchObject({ fetched: "a" });
    expect(manifest.files.map((f: { name: string }) => f.name)).toEqual([
      "shared.js",
      "model-a.onnx",
    ]);
  });

  it("同じ版でも、別の組を求められたら、足りない組のファイルを取得する", async () => {
    // Given
    const { parts, network, deps } = setup();
    await publishGrouped(network, deps.digest);
    await parts.prepare("a");
    network.requested.length = 0;

    // When
    await parts.prepare("b");

    // Then
    expect(network.requested).toEqual([
      "/sheet-reading/latest.json",
      "/sheet-reading/g1/model-b.onnx",
    ]);
  });
});
