import { describe, expect, it } from "vitest";
import { allMembersOf, peopleOf, type ServerPeopleTeam } from "./people";

const member = (id: string, name: string) => ({
  user_id: id,
  users: { name },
});

// 自分(わたなべ)は2つのチームに所属する。行もメンバーも名前の順と違う並びで受ける。
const rows: ServerPeopleTeam[] = [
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

describe("peopleOf", () => {
  it("チームはチーム名の昇順、各チームのメンバーは自分が先頭でほかは名前の昇順にし、自分のIDを持つ", () => {
    // Given

    // When
    const result = peopleOf(rows, "self");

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
    const result = peopleOf([], "self");

    // Then
    expect(result.teams).toEqual([]);
  });
});

describe("allMembersOf", () => {
  it("所属する全チームのメンバーを、複数のチームにいる人も1回だけ、自分を先頭にほかは名前の昇順で並べる", () => {
    // Given
    const people = peopleOf(rows, "self");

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
});
