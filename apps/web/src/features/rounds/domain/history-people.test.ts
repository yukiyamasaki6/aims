import { describe, expect, it } from "vitest";
import {
  allMembersOf,
  historyPeopleOf,
  memberIdsOf,
  type ServerHistoryTeam,
  selfNameOf,
  toggleOwner,
} from "./history-people";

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

const people = historyPeopleOf(rows, "self");

describe("historyPeopleOf", () => {
  it("チームはチーム名の昇順、各チームのメンバーは自分が先頭でほかは名前の昇順にし、自分のIDを持つ", () => {
    // Given

    // When
    const result = historyPeopleOf(rows, "self");

    // Then
    expect(result).toEqual({
      selfId: "self",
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

  it("所属するチームが無ければ、チームは空である", () => {
    // Given

    // When
    const result = historyPeopleOf([], "self");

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
    const alone = historyPeopleOf([], "self");

    // When
    const members = allMembersOf(alone);

    // Then
    expect(members).toEqual([]);
  });
});

describe("selfNameOf", () => {
  it("自分の名前を、所属するチームのメンバーから得る", () => {
    expect(selfNameOf(people)).toBe("わたなべ");
  });

  it("自分がメンバーでないチームは飛ばして、ほかのチームから得る", () => {
    // Given
    const withoutSelf = historyPeopleOf(
      [
        { id: "team-a", name: "あ", team_members: [member("kato", "かとう")] },
        rows[0],
      ],
      "self",
    );

    // When
    const name = selfNameOf(withoutSelf);

    // Then
    expect(name).toBe("わたなべ");
  });

  it("所属するチームが無ければnullにする", () => {
    expect(selfNameOf(historyPeopleOf([], "self"))).toBeNull();
  });
});

describe("memberIdsOf", () => {
  it("チームのメンバー全員のIDを、メンバーの並びで返す", () => {
    expect(memberIdsOf(people.teams[0])).toEqual(["self", "aoki", "ueda"]);
  });
});

describe("toggleOwner", () => {
  it("選んでいない人は末尾に足し、選んでいる人は外す", () => {
    expect(toggleOwner(["self"], "aoki")).toEqual(["self", "aoki"]);
    expect(toggleOwner(["self", "aoki"], "self")).toEqual(["aoki"]);
  });
});
