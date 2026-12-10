import { describe, expect, it } from "vitest";
import type { People } from "@/teams";
import { memberIdsOf, selfNameOf, toggleOwner } from "./owners";

const person = (id: string, name: string) => ({ id, name });

// 自分(わたなべ)は2つのチームに所属する。チームとメンバーは、照会の値と同じく、名前の昇順(自分が先頭)である。
const people: People = {
  selfId: "self",
  teams: [
    {
      id: "team-morning",
      name: "朝練",
      members: [
        person("self", "わたなべ"),
        person("aoki", "あおき"),
        person("ueda", "うえだ"),
      ],
    },
    {
      id: "team-night",
      name: "夜練",
      members: [person("self", "わたなべ"), person("kato", "かとう")],
    },
  ],
};

describe("selfNameOf", () => {
  it("自分の名前を、所属するチームのメンバーから得る", () => {
    expect(selfNameOf(people)).toBe("わたなべ");
  });

  it("自分がメンバーでないチームは飛ばして、ほかのチームから得る", () => {
    // Given
    const withoutSelf: People = {
      selfId: "self",
      teams: [
        { id: "team-a", name: "あ", members: [person("kato", "かとう")] },
        people.teams[1],
      ],
    };

    // When
    const name = selfNameOf(withoutSelf);

    // Then
    expect(name).toBe("わたなべ");
  });

  it("所属するチームが無ければnullにする", () => {
    expect(selfNameOf({ selfId: "self", teams: [] })).toBeNull();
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
