import { describe, it, expect } from "vitest";
import { slotsToBlocks } from "@/lib/flowcharts/instantiate";
import type { Tables } from "@/types/supabase";

type Slot = Tables<"catalog_requirement_slots">;

const FLOWCHART_ID = "flowchart-1";

function slot(overrides: Partial<Slot>): Slot {
  return {
    id: "slot-1",
    program_id: "program-1",
    group_id: null,
    year_number: 1,
    season: "fall",
    sort_order: 0,
    kind: "course",
    course_id: null,
    label: null,
    required_attribute_id: null,
    credits: null,
    category_hint: null,
    notes: null,
    ...overrides,
  };
}

describe("slotsToBlocks", () => {
  it("copies a course slot into a block that remembers which slot it came from", () => {
    const blocks = slotsToBlocks(
      [slot({ id: "slot-csci-141", year_number: 1, season: "fall", sort_order: 2, course_id: "course-csci-141", credits: 4, category_hint: "CS/SWE" })],
      FLOWCHART_ID,
    );

    expect(blocks).toEqual([
      {
        flowchart_id: "flowchart-1",
        source_slot_id: "slot-csci-141",
        year_number: 1,
        season: "fall",
        sort_order: 2,
        kind: "course",
        course_id: "course-csci-141",
        label: null,
        required_attribute_id: null,
        category_hint: "CS/SWE",
        // Q3(b): a course's credits come from the catalog; an override here
        // would claim the user changed something they didn't.
        credits_override: null,
        is_user_modified: false,
      },
    ]);
  });

  it("keeps a placeholder's credits, since there's no catalog course to read them from", () => {
    const [block] = slotsToBlocks(
      [slot({ id: "slot-gened", kind: "placeholder", label: "General Education – Elective", course_id: null, credits: 3 })],
      FLOWCHART_ID,
    );

    expect(block).toMatchObject({
      kind: "placeholder",
      label: "General Education – Elective",
      course_id: null,
      credits_override: 3,
      source_slot_id: "slot-gened",
    });
  });

  it("places an 'anytime that year' slot (null season) in fall, since a block must have a season", () => {
    const [block] = slotsToBlocks([slot({ season: null, year_number: 2 })], FLOWCHART_ID);

    expect(block).toMatchObject({ year_number: 2, season: "fall" });
  });

  it("returns one block per slot, in the same order", () => {
    const blocks = slotsToBlocks(
      [slot({ id: "a", sort_order: 0 }), slot({ id: "b", sort_order: 1 }), slot({ id: "c", season: "spring", sort_order: 0 })],
      FLOWCHART_ID,
    );

    expect(blocks.map((b) => b.source_slot_id)).toEqual(["a", "b", "c"]);
  });
});
