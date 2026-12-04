import { describe, expect, it } from "vitest";
import {
  allMembersOf,
  type HistoryPeople,
  historyInputWithin,
  historyPeopleOf,
  type ServerHistoryTeam,
} from "./history-people";
import { DEFAULT_HISTORY_INPUT } from "./history-view-state";

const member = (id: string, name: string) => ({
  user_id: id,
  users: { name },
});

// 自分(わたなべ)は2つのチームに所属する。行もメンバーも名前の順と違う並びで受ける。
const rows: ServerHistoryTeam[] = [
  {
    id: "team-night",
    name: "夜練",
    team_members: [member("kato", "かとう"), member("self", "わたなべ")],
  },
  {
    id: "team-morning",
    name: "朝練",
    team_members: [
      member("ueda", "うえだ"),
      member("self", "わたなべ"),
      member("aoki", "あおき"),
    ],
  },
];

const people = historyPeopleOf(rows, { id: "self", name: "わたなべ" });

describe("historyPeopleOf", () => {
  it("チームはチーム名の昇順、各チームのメンバーは自分が先頭でほかは名前の昇順にし、自分のIDと名前を持つ", () => {
    // Given

    // When
    const result = historyPeopleOf(rows, { id: "self", name: "わたなべ" });

    // Then
    expect(result).toEqual({
      selfId: "self",
      selfName: "わたなべ",
      teams: [
        {
          id: "team-morning",
          name: "朝練",
          members: [
            { id: "self", name: "わたなべ" },
            { id: "aoki", name: "あおき" },
            { id: "ueda", name: "うえだ" },
          ],
        },
        {
          id: "team-night",
          name: "夜練",
          members: [
            { id: "self", name: "わたなべ" },
            { id: "kato", name: "かとう" },
          ],
        },
      ],
    });
  });

  it("名前を決めていない自分は、名前をnullにする", () => {
    // Given

    // When
    const result = historyPeopleOf([], { id: "self", name: null });

    // Then
    expect(result.selfName).toBeNull();
  });

  it("所属するチームが無ければ、チームは空である", () => {
    // Given

    // When
    const result = historyPeopleOf([], { id: "self", name: "わたなべ" });

    // Then
    expect(result.teams).toEqual([]);
  });
});

describe("allMembersOf", () => {
  it("所属する全チームのメンバーを、複数のチームにいる人も1回だけ、自分を先頭にほかは名前の昇順で並べる", () => {
    // Given

    // When
    const members = allMembersOf(people);

    // Then
    expect(members).toEqual([
      { id: "self", name: "わたなべ" },
      { id: "aoki", name: "あおき" },
      { id: "ueda", name: "うえだ" },
      { id: "kato", name: "かとう" },
    ]);
  });

  it("所属するチームが無ければ、空にする", () => {
    // Given
    const alone = historyPeopleOf([], { id: "self", name: "わたなべ" });

    // When
    const members = allMembersOf(alone);

    // Then
    expect(members).toEqual([]);
  });
});

describe("historyInputWithin", () => {
  const input = (teamId: string | null, ownerIds: string[]) => ({
    ...DEFAULT_HISTORY_INPUT,
    bowType: "recurve" as const,
    teamId,
    ownerIds,
  });
  const within = (
    value: ReturnType<typeof input>,
    of: HistoryPeople = people,
  ) => historyInputWithin(value, of);

  it("選べない人もチームも無ければ、受けた入力値をそのまま返す", () => {
    // Given
    const value = input("team-morning", ["self", "aoki"]);
    const unspecified = input(null, []);

    // When
    const kept = within(value);
    const keptUnspecified = within(unspecified);

    // Then
    expect(kept).toBe(value);
    expect(keptUnspecified).toBe(unspecified);
  });

  it("チームが指定なしで利用者が残っていれば、利用者を空にする", () => {
    // Given
    const value = input(null, ["aoki"]);

    // When
    const result = within(value);

    // Then
    expect(result).toEqual(input(null, []));
  });

  it("選んだチームが所属から外れていれば、チームを指定なしに、利用者を空にする", () => {
    // Given
    const value = input("team-left", ["self", "aoki"]);

    // When
    const result = within(value);

    // Then
    expect(result).toEqual(input(null, []));
  });

  it("選んだ利用者の一部がチームのメンバーでなければ、その人だけを外し、ほかの選択と条件を残す", () => {
    // Given
    const value = input("team-morning", ["self", "kato", "ueda"]);

    // When
    const result = within(value);

    // Then
    expect(result).toEqual(input("team-morning", ["self", "ueda"]));
  });

  it("選んだ利用者が全員メンバーでなければ、チームを指定なしに、利用者を空にする", () => {
    // Given
    const value = input("team-morning", ["kato"]);

    // When
    const result = within(value);

    // Then
    expect(result).toEqual(input(null, []));
  });
});
