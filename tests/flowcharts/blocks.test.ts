import { describe, it, expect } from "vitest";
import { parseBlockPatch, parseCustomBlockInput } from "@/lib/flowcharts/blocks";

describe("parseBlockPatch", () => {
  it("accepts notes, status and credit_source", () => {
    expect(parseBlockPatch({ notes: "take with Prof X", status: "transferred", credit_source: "AP Calc BC (5)" })).toEqual({
      value: { notes: "take with Prof X", status: "transferred", credit_source: "AP Calc BC (5)" },
    });
  });

  it("turns blank text into null so clearing a note doesn't store whitespace", () => {
    expect(parseBlockPatch({ notes: "   " })).toEqual({ value: { notes: null } });
    expect(parseBlockPatch({ notes: null })).toEqual({ value: { notes: null } });
  });

  it("rejects fields that aren't plain edits, so a client can't move or re-type a block here", () => {
    expect(parseBlockPatch({ year_number: 2 })).toEqual({ error: "Cannot update field(s): year_number" });
    expect(parseBlockPatch({ notes: "x", kind: "course" })).toEqual({ error: "Cannot update field(s): kind" });
  });

  it("rejects an unknown status, a non-string note, an empty patch and a non-object", () => {
    expect(parseBlockPatch({ status: "done" })).toHaveProperty("error");
    expect(parseBlockPatch({ notes: 5 })).toHaveProperty("error");
    expect(parseBlockPatch({})).toEqual({ error: "Nothing to update" });
    expect(parseBlockPatch(null)).toHaveProperty("error");
    expect(parseBlockPatch([])).toHaveProperty("error");
  });
});

describe("parseCustomBlockInput", () => {
  const valid = { label: "Study Abroad - Prague", year_number: 3, season: "spring", credits: 12 };

  it("accepts a valid custom block and trims the label", () => {
    expect(parseCustomBlockInput({ ...valid, label: "  Study Abroad - Prague " })).toEqual({ value: valid });
  });

  it("treats missing credits as null (an extracurricular can carry no credits)", () => {
    expect(parseCustomBlockInput({ label: "ACM Officer", year_number: 2, season: "fall" })).toEqual({
      value: { label: "ACM Officer", year_number: 2, season: "fall", credits: null },
    });
  });

  it("rejects a blank label, a bad year, an unknown season and out-of-range credits", () => {
    expect(parseCustomBlockInput({ ...valid, label: "  " })).toEqual({ error: "label is required" });
    expect(parseCustomBlockInput({ ...valid, year_number: 0 })).toHaveProperty("error");
    expect(parseCustomBlockInput({ ...valid, year_number: 1.5 })).toHaveProperty("error");
    expect(parseCustomBlockInput({ ...valid, season: "winter" })).toHaveProperty("error");
    expect(parseCustomBlockInput({ ...valid, credits: -1 })).toHaveProperty("error");
    expect(parseCustomBlockInput({ ...valid, credits: 1000 })).toHaveProperty("error");
    expect(parseCustomBlockInput({ ...valid, credits: "3" })).toHaveProperty("error");
  });
});
