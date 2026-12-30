import type { IdentityReader } from "@/session";
import { type DeviceStorage, sheetOriginsName } from "@/storage";

// 写真から作ったラウンドの出所。ラウンドのIDごとに、読んだ部品の版を端末に残す。サーバーの契約には載せない。
export type SheetOrigins = {
  record(roundId: string, version: string): void;
  versionOf(roundId: string): string | null;
};

export function createSheetOrigins(deps: {
  storage: Pick<DeviceStorage, "local">;
  identity: IdentityReader;
}): SheetOrigins {
  function handle() {
    const userId = deps.identity.read();
    return userId ? deps.storage.local(sheetOriginsName(userId)) : null;
  }
  function read(): Record<string, string> {
    const raw = handle()?.read();
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  }
  return {
    record(roundId, version) {
      handle()?.write(JSON.stringify({ ...read(), [roundId]: version }));
    },
    versionOf: (roundId) => read()[roundId] ?? null,
  };
}
