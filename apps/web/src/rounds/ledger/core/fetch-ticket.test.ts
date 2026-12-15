import { describe, expect, it } from "vitest";
import type { SyncOperation } from "../../rules";
import {
  roundCreated,
  roundDisabled,
  roundTables,
  roundUpdated,
} from "../../rules/round-op-test-helpers";
import {
  acceptBulk,
  acceptFetched,
  appendPending,
  applySendResults,
  EMPTY_RECORD,
  issueBulkTicket,
  issueFetchTicket,
  type RoundRecord,
  refreshPlan,
  type ServerRound,
  type StoredGroup,
} from ".";

const op = (id: string): SyncOperation =>
  roundUpdated({ eventId: id, changes: { name: id } });

const confirm = (record: RoundRecord, eventId: string): RoundRecord =>
  applySendResults(
    record,
    [eventId],
    [{ applied: true, appliedFields: null, hasRejectedFields: false }],
  ).record;

const fetchedBase = { tables: roundTables() };

function serverRound(
  id: string,
  owners: ServerRound["owners"] = [owner("user-1", 1)],
): ServerRound {
  return {
    id,
    name: "午後練習",
    date: "2026-09-20",
    format: "indoor",
    bow_type: "compound",
    status: "completed",
    owners,
    invite: null,
    distances: [
      {
        id: "d-1",
        position_key: "a",
        distance: 18,
        total_ends: 10,
        arrows_per_end: 3,
        target_face_id: "face-1",
        is_marked: true,
        shots: [
          {
            distance_id: "d-1",
            end_number: 1,
            shot_number: 1,
            shooter_number: 2,
            score_str: "10",
            score_int: 10,
          },
        ],
      },
      {
        id: "d-2",
        position_key: "b",
        distance: null,
        total_ends: 6,
        arrows_per_end: 3,
        target_face_id: "face-1",
        is_marked: false,
        shots: [],
      },
    ],
  };
}

function owner(
  userId: string,
  shooterNumber: number | null,
  createdAt = "2026-09-15T00:00:00+00:00",
  name: string | null = null,
): ServerRound["owners"][number] {
  return {
    user_id: userId,
    shooter_number: shooterNumber,
    created_at: createdAt,
    users: name === null ? null : { name },
  };
}

const receipt = <T>(data: T, fetchedBy = "user-1", currentUser = "user-1") => ({
  currentUser,
  fetchedBy,
  data,
});

describe("refreshPlan", () => {
  it("端末に削除の変更があれば、取得せずに見つからないとする(確定の有無に依らない)", () => {
    // Given
    const deleted = appendPending({ base: fetchedBase, items: [] }, [
      roundDisabled(),
    ]);

    // When
    const plans = [
      refreshPlan(deleted),
      refreshPlan(confirm(deleted, "e-round-disabled")),
    ];

    // Then
    expect(plans).toEqual(["not-found", "not-found"]);
  });

  it("写しが無く作成が未確定なら、取得せずに延期する。作成が確定すれば取得する", () => {
    // Given
    const created = appendPending(EMPTY_RECORD, [roundCreated()]);

    // When
    const plans = [
      refreshPlan(created),
      refreshPlan(confirm(created, "e-round-created")),
    ];

    // Then
    expect(plans).toEqual(["deferred", "fetch"]);
  });

  it("端末に無いラウンド、写しのあるラウンド、見つからないと分かった写しは、取得する", () => {
    // Given
    const records = [
      undefined,
      { base: fetchedBase, items: [] },
      { base: null, items: [] },
    ];

    // When
    const plans = records.map(refreshPlan);

    // Then
    expect(plans).toEqual(["fetch", "fetch", "fetch"]);
  });
});

describe("issueFetchTicket・acceptFetched", () => {
  it("取得した行を写しにし、始めたときに確定していた変更を控えとして外す。始めた後に確定した変更は控えに入らない", () => {
    // Given
    const record = confirm(
      appendPending(EMPTY_RECORD, [op("a"), op("b")]),
      "a",
    );
    const ticket = issueFetchTicket(record);

    // When
    const accepted = acceptFetched(ticket, receipt(serverRound("round-1")));

    // Then
    expect(accepted?.covered).toEqual(["a"]);
    expect(accepted?.base?.tables.round.config).toEqual({
      name: "午後練習",
      roundDate: "2026-09-20",
      format: "indoor",
      bowType: "compound",
    });
  });

  it("見つからないを、写しの印(null)として受け入れる。端末に記録が無くても同じ", () => {
    // Given
    const tickets = [
      issueFetchTicket({ base: fetchedBase, items: [] }),
      issueFetchTicket(undefined),
    ];

    // When
    const accepted = tickets.map((ticket) =>
      acceptFetched(ticket, receipt(null)),
    );

    // Then
    expect(accepted).toEqual([
      { base: null, covered: [] },
      { base: null, covered: [] },
    ]);
  });

  it("始めたときに作成が未確定だったラウンドは、取得の間に作成が確定しても、見つからないを採らない。見つかった結果は受け入れる", () => {
    // Given
    const created = appendPending(EMPTY_RECORD, [roundCreated()]);
    const ticket = issueFetchTicket(created);

    // When
    const notFound = acceptFetched(ticket, receipt(null));
    const found = acceptFetched(ticket, receipt(serverRound("round-1")));

    // Then
    expect(notFound).toBeNull();
    expect(found?.base).not.toBeNull();
  });

  it("取得に使った利用者が記録の利用者でなければ、受け入れない", () => {
    // Given
    const ticket = issueFetchTicket(undefined);

    // When
    const accepted = acceptFetched(
      ticket,
      receipt(serverRound("round-1"), "user-2", "user-1"),
    );

    // Then
    expect(accepted).toBeNull();
  });
});

describe("サーバーの行から写しを作る", () => {
  it("距離と距離ごとの矢をまとめて表に入れ、ラウンドと距離の行を削除されていないものにする", () => {
    // Given
    const ticket = issueFetchTicket(undefined);

    // When
    const tables = acceptFetched(ticket, receipt(serverRound("round-1")))?.base
      ?.tables;

    // Then
    expect(tables?.round).toMatchObject({
      status: "completed",
      disabled: false,
      readOnly: false,
    });
    expect(
      tables?.distances.map((d) => [d.id, d.distance, d.disabled]),
    ).toEqual([
      ["d-1", 18, false],
      ["d-2", null, false],
    ]);
    expect(tables?.distances[0]).not.toHaveProperty("shots");
    expect(tables?.shots).toEqual([
      {
        distance_id: "d-1",
        end_number: 1,
        shot_number: 1,
        shooter_number: 2,
        score_str: "10",
        score_int: 10,
      },
    ]);
  });

  it("所有者を、加わった順(同時は利用者ID順)に、番号と名前の無い所有者も含めて並べる", () => {
    // Given
    const owners = [
      owner("user-3", 3, "2026-09-16T00:00:00+00:00", "さとう"),
      owner("user-2", null, "2026-09-15T00:00:00+00:00"),
      owner("user-1", 1, "2026-09-15T00:00:00+00:00", "わたなべ"),
    ];

    // When
    const tables = acceptFetched(
      issueFetchTicket(undefined),
      receipt(serverRound("round-1", owners)),
    )?.base?.tables;

    // Then
    expect(tables?.owners).toEqual([
      { user_id: "user-1", shooter_number: 1, name: "わたなべ" },
      { user_id: "user-2", shooter_number: null, name: null },
      { user_id: "user-3", shooter_number: 3, name: "さとう" },
    ]);
  });

  it("招待コードと期限を表に入れ、無ければnullにする", () => {
    // Given
    const withInvite: ServerRound = {
      ...serverRound("round-1"),
      invite: { code: "ABCD2345", expires_at: "2026-12-20T00:00:00+00:00" },
    };

    // When
    const tables = [withInvite, serverRound("round-1")].map(
      (round) =>
        acceptFetched(issueFetchTicket(undefined), receipt(round))?.base
          ?.tables,
    );

    // Then
    expect(tables.map((t) => t?.invite)).toEqual([
      { code: "ABCD2345", expiresAt: "2026-12-20T00:00:00+00:00" },
      null,
    ]);
  });

  it("取得に使った利用者が所有者でなければ、読むだけの写しにする", () => {
    // Given
    const round = serverRound("round-1", [owner("user-2", 1)]);

    // When
    const tables = acceptFetched(issueFetchTicket(undefined), receipt(round))
      ?.base?.tables;

    // Then
    expect(tables?.round.readOnly).toBe(true);
  });
});

describe("issueBulkTicket・acceptBulk", () => {
  const stored = (entries: StoredGroup["entries"]): StoredGroup => ({
    base: fetchedBase,
    entries,
  });
  const created = roundCreated({ roundId: "pending" });

  it("保存の組のうち、作成が確定したものを対象にする。削除の変更が残る組も対象にする", () => {
    // Given
    const groups = new Map<string, StoredGroup>([
      ["kept", stored([])],
      ["deleting", stored([{ eventId: "e-del", operation: roundDisabled() }])],
      ["pending", stored([{ eventId: created.eventId, operation: created }])],
      [
        "created",
        stored([
          {
            eventId: created.eventId,
            operation: created,
            confirmedFields: null,
          },
        ]),
      ],
    ]);

    // When
    const ticket = issueBulkTicket(groups, new Map());

    // Then
    expect(ticket.targets).toEqual(["kept", "deleting", "created"]);
  });

  it("控えは、保存の確定の印(別のタブが付けたもの)と、メモリの確定済みの変更(保存が終わっていないもの)の和にする", () => {
    // Given
    const groups = new Map([
      [
        "round-1",
        stored([
          {
            eventId: "by-other-tab",
            operation: op("x"),
            confirmedFields: null,
          },
        ]),
      ],
    ]);
    const records = new Map<string, RoundRecord>([
      [
        "round-1",
        confirm(
          appendPending(EMPTY_RECORD, [op("in-memory"), op("unsent")]),
          "in-memory",
        ),
      ],
      ["memory-only", confirm(appendPending(EMPTY_RECORD, [op("m")]), "m")],
    ]);

    // When
    const ticket = issueBulkTicket(groups, records);

    // Then
    expect(ticket.covered.get("round-1")).toEqual([
      "by-other-tab",
      "in-memory",
    ]);
    expect(ticket.covered.get("memory-only")).toEqual(["m"]);
  });

  it("返ったラウンドは写しにし、返らなかった対象は見つからないとして、ラウンドごとの控えとともに受け入れる", () => {
    // Given
    const groups = new Map([
      [
        "returned",
        stored([{ eventId: "r", operation: op("r"), confirmedFields: null }]),
      ],
      ["gone", stored([])],
    ]);
    const ticket = issueBulkTicket(groups, new Map());

    // When
    const accepted = acceptBulk(
      ticket,
      receipt([serverRound("returned"), serverRound("other-device")]),
    );

    // Then
    expect([...(accepted?.keys() ?? [])]).toEqual([
      "returned",
      "other-device",
      "gone",
    ]);
    expect(accepted?.get("returned")?.covered).toEqual(["r"]);
    expect(accepted?.get("other-device")).toMatchObject({ covered: [] });
    expect(accepted?.get("other-device")?.base).not.toBeNull();
    expect(accepted?.get("gone")).toEqual({ base: null, covered: [] });
  });

  it("取得に使った利用者が記録の利用者でなければ、受け入れない", () => {
    // Given
    const ticket = issueBulkTicket(new Map([["gone", stored([])]]), new Map());

    // When
    const accepted = acceptBulk(ticket, receipt([], "user-2", "user-1"));

    // Then
    expect(accepted).toBeNull();
  });
});
