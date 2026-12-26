import { describe, it, expect } from "vitest";
import { MoveRejectedError, parseMoveTarget, planMove, type BlockPosition } from "@/lib/flowcharts/move-blocks";

// Offline tests for the move math. Columns are built from ids in display
// order; `apply` writes planMove's changes back so each test can check the
// resulting order of whole columns, not just the returned rows.

type Season = BlockPosition["season"];

function col(year: number, season: Season, ids: string[]): BlockPosition[] {
  return ids.map((id, i) => ({ id, year_number: year, season, sort_order: i, flowchart_id: "f", kind: "course" }));
}

function apply(blocks: BlockPosition[], changes: BlockPosition[]): BlockPosition[] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  for (const c of changes) byId.set(c.id, c);
  return [...byId.values()];
}

/** Ids in a column, in display order (sort_order, ties by id). */
function order(blocks: BlockPosition[], year: number, season: Season): string[] {
  return columnRows(blocks, year, season).map((b) => b.id);
}

function sortOrders(blocks: BlockPosition[], year: number, season: Season): number[] {
  return columnRows(blocks, year, season).map((b) => b.sort_order);
}

function columnRows(blocks: BlockPosition[], year: number, season: Season) {
  return blocks
    .filter((b) => b.year_number === year && b.season === season)
    .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
}

const FALL = { year_number: 1, season: "fall" as const };
const SPRING = { year_number: 1, season: "spring" as const };

describe("planMove within one column", () => {
  const fall = col(1, "fall", ["A", "B", "C", "D"]);

  it("moves a block down, shifting the blocks it passes up by one", () => {
    const after = apply(fall, planMove(fall, null, "A", { ...FALL, index: 2 }));
    expect(order(after, 1, "fall")).toEqual(["B", "C", "A", "D"]);
    expect(sortOrders(after, 1, "fall")).toEqual([0, 1, 2, 3]);
  });

  it("moves a block up, shifting the blocks it passes down by one", () => {
    const after = apply(fall, planMove(fall, null, "D", { ...FALL, index: 1 }));
    expect(order(after, 1, "fall")).toEqual(["A", "D", "B", "C"]);
    expect(sortOrders(after, 1, "fall")).toEqual([0, 1, 2, 3]);
  });

  it("moves a block to the top and to the bottom", () => {
    expect(order(apply(fall, planMove(fall, null, "C", { ...FALL, index: 0 })), 1, "fall")).toEqual(["C", "A", "B", "D"]);
    expect(order(apply(fall, planMove(fall, null, "B", { ...FALL, index: 3 })), 1, "fall")).toEqual(["A", "C", "D", "B"]);
  });

  it("writes nothing when a block is dropped back on its own position", () => {
    expect(planMove(fall, null, "B", { ...FALL, index: 1 })).toEqual([]);
  });

  it("returns only the rows whose position changed", () => {
    // Swapping C and D leaves A and B exactly where they were.
    const changed = planMove(fall, null, "D", { ...FALL, index: 2 });
    expect(changed.map((b) => b.id).sort()).toEqual(["C", "D"]);
  });
});

describe("planMove across columns", () => {
  const fall = col(1, "fall", ["A", "B", "C", "D"]);
  const spring = col(1, "spring", ["X", "Y"]);

  it("closes the gap in the old column and opens one in the new column", () => {
    const after = apply([...fall, ...spring], planMove(fall, spring, "B", { ...SPRING, index: 0 }));

    expect(order(after, 1, "fall")).toEqual(["A", "C", "D"]);
    expect(sortOrders(after, 1, "fall")).toEqual([0, 1, 2]);
    expect(order(after, 1, "spring")).toEqual(["B", "X", "Y"]);
    expect(sortOrders(after, 1, "spring")).toEqual([0, 1, 2]);
  });

  it("gives the moved block its new year and season", () => {
    const changed = planMove(fall, spring, "B", { year_number: 2, season: "summer", index: 0 });
    expect(changed.find((b) => b.id === "B")).toMatchObject({ year_number: 2, season: "summer", sort_order: 0 });
  });

  it("moves into an empty column", () => {
    const after = apply(fall, planMove(fall, [], "B", { year_number: 2, season: "summer", index: 0 }));
    expect(order(after, 2, "summer")).toEqual(["B"]);
    expect(sortOrders(after, 2, "summer")).toEqual([0]);
    expect(order(after, 1, "fall")).toEqual(["A", "C", "D"]);
  });

  it("moves out of a column that becomes empty, touching only the moved block", () => {
    const lonely = col(2, "summer", ["Z"]);
    const changed = planMove(lonely, spring, "Z", { ...SPRING, index: 2 });

    expect(changed.map((b) => b.id)).toEqual(["Z"]);
    expect(order(apply([...lonely, ...spring], changed), 1, "spring")).toEqual(["X", "Y", "Z"]);
  });

  it("moves to the end of the new column", () => {
    const after = apply([...fall, ...spring], planMove(fall, spring, "A", { ...SPRING, index: 2 }));
    expect(order(after, 1, "spring")).toEqual(["X", "Y", "A"]);
  });
});

describe("planMove with messy input", () => {
  it("doesn't depend on the order the rows arrive in (the DB returns them unordered)", () => {
    const fall = col(1, "fall", ["A", "B", "C", "D"]);
    const shuffled = [fall[2], fall[0], fall[3], fall[1]];

    const after = apply(fall, planMove(shuffled, null, "D", { ...FALL, index: 0 }));
    expect(order(after, 1, "fall")).toEqual(["D", "A", "B", "C"]);
  });

  it("repairs duplicate sort_orders (two custom blocks added at once), keeping order by id", () => {
    const fall: BlockPosition[] = [
      { ...col(1, "fall", ["A"])[0], sort_order: 0 },
      { ...col(1, "fall", ["C"])[0], sort_order: 1 },
      { ...col(1, "fall", ["B"])[0], sort_order: 1 },
      { ...col(1, "fall", ["D"])[0], sort_order: 2 },
    ];
    const after = apply(fall, planMove(fall, null, "D", { ...FALL, index: 0 }));

    expect(order(after, 1, "fall")).toEqual(["D", "A", "B", "C"]);
    expect(sortOrders(after, 1, "fall")).toEqual([0, 1, 2, 3]);
  });

  it("closes gaps in sort_order", () => {
    const fall = col(1, "fall", ["A", "B", "C"]).map((b, i) => ({ ...b, sort_order: i * 10 }));
    const after = apply(fall, planMove(fall, null, "C", { ...FALL, index: 0 }));

    expect(order(after, 1, "fall")).toEqual(["C", "A", "B"]);
    expect(sortOrders(after, 1, "fall")).toEqual([0, 1, 2]);
  });
});

describe("planMove rejects impossible moves", () => {
  const fall = col(1, "fall", ["A", "B", "C"]);
  const spring = col(1, "spring", ["X"]);

  it("rejects an index past the end of the column (decision: reject, don't clamp)", () => {
    expect(() => planMove(fall, null, "A", { ...FALL, index: 3 })).toThrow(MoveRejectedError);
    expect(() => planMove(fall, spring, "A", { ...SPRING, index: 2 })).toThrow();
  });

  it("rejects a negative or fractional index", () => {
    expect(() => planMove(fall, null, "A", { ...FALL, index: -1 })).toThrow();
    expect(() => planMove(fall, null, "A", { ...FALL, index: 0.5 })).toThrow();
  });

  it("rejects a block that isn't in the source column", () => {
    expect(() => planMove(fall, spring, "X", { ...SPRING, index: 0 })).toThrow();
  });
});

describe("parseMoveTarget", () => {
  it("accepts a year, season and index", () => {
    expect(parseMoveTarget({ year_number: 2, season: "spring", index: 0 })).toEqual({
      value: { year_number: 2, season: "spring", index: 0 },
    });
  });

  it("rejects a bad year, season or index, and a non-object body", () => {
    expect(parseMoveTarget({ year_number: 0, season: "fall", index: 0 })).toHaveProperty("error");
    expect(parseMoveTarget({ year_number: 1, season: "winter", index: 0 })).toHaveProperty("error");
    expect(parseMoveTarget({ year_number: 1, season: "fall", index: -1 })).toHaveProperty("error");
    expect(parseMoveTarget({ year_number: 1, season: "fall", index: "2" })).toHaveProperty("error");
    expect(parseMoveTarget({ year_number: 1, season: "fall" })).toHaveProperty("error");
    expect(parseMoveTarget(null)).toHaveProperty("error");
  });
});
