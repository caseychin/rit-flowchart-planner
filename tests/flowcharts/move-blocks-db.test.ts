import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";
import { instantiateFlowchart } from "@/lib/flowcharts/instantiate";
import { MoveRejectedError, moveBlock } from "@/lib/flowcharts/move-blocks";

// moveBlock against the real dev DB, on flowcharts instantiated from CS BS so
// the columns hold the real mix of course/placeholder/coop blocks. Runs as
// signed-in users (publishable key), so RLS applies. The owner has TWO
// flowcharts: moves in one must never touch the other.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

type Client = SupabaseClient<Database>;
type Season = Database["public"]["Enums"]["term_season"];

let owner: Client;
let stranger: Client;
let flowchartId: string;
let otherFlowchartId: string;

async function signedIn(label: string) {
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set (see .env.example)");
  }
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signUp({
    email: `move-test-${label}-${Date.now()}@example.com`,
    password: "move-test-password-not-real-123!",
  });
  if (error || !data.session) {
    throw new Error(`Sign-up failed to return a session (is "Confirm email" still ON in dev?): ${error?.message}`);
  }
  return { client, userId: data.user!.id };
}

async function csBsFlowchart(client: Client, userId: string, name: string) {
  const { data: program, error: programError } = await client
    .from("catalog_programs")
    .select("id")
    .eq("slug", "computer-science-bs")
    .single();
  if (programError) throw programError;

  const { data, error } = await client.from("flowcharts").insert({ name, user_id: userId }).select("id").single();
  if (error) throw error;
  await instantiateFlowchart(client, data.id, program.id);
  return data.id;
}

/** A column's blocks in display order, with the fields a move must not change. */
async function column(fcId: string, year: number, season: Season) {
  const { data, error } = await owner
    .from("flowchart_blocks")
    .select("id, sort_order, kind, label, course_id, credits_override, is_user_modified, updated_at")
    .eq("flowchart_id", fcId)
    .eq("year_number", year)
    .eq("season", season)
    .order("sort_order")
    .order("id");
  if (error) throw error;
  return data;
}

async function allPositions(fcId: string) {
  const { data, error } = await owner
    .from("flowchart_blocks")
    .select("id, year_number, season, sort_order")
    .eq("flowchart_id", fcId)
    .order("id");
  if (error) throw error;
  return data;
}

/** Everything about a block except where it sits and when it was edited. */
function identity(b: { id: string; kind: string; label: string | null; course_id: string | null; credits_override: number | null }) {
  return { id: b.id, kind: b.kind, label: b.label, course_id: b.course_id, credits_override: b.credits_override };
}

describe("moveBlock against dev (CS BS flowcharts)", () => {
  beforeAll(async () => {
    const a = await signedIn("owner");
    owner = a.client;
    stranger = (await signedIn("stranger")).client;
    flowchartId = await csBsFlowchart(owner, a.userId, "Task 8 move");
    otherFlowchartId = await csBsFlowchart(owner, a.userId, "Task 8 move (untouched)");
  });

  afterAll(async () => {
    await owner.from("flowcharts").delete().in("id", [flowchartId, otherFlowchartId]);
  });

  it("reorders within a column without changing any block's kind, label, course or credits", async () => {
    const before = await column(flowchartId, 1, "fall"); // CS BS Y1 Fall has 6 blocks
    const last = before[before.length - 1];

    await moveBlock(owner, last.id, { year_number: 1, season: "fall", index: 0 });

    const after = await column(flowchartId, 1, "fall");
    expect(after.map((b) => b.id)).toEqual([last.id, ...before.slice(0, -1).map((b) => b.id)]);
    expect(after.map((b) => b.sort_order)).toEqual(before.map((_, i) => i));
    expect(after.map(identity).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      before.map(identity).sort((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it("moves across columns, renumbering both and keeping everyone else's order", async () => {
    const fallBefore = await column(flowchartId, 2, "fall");
    const springBefore = await column(flowchartId, 2, "spring");
    const moving = fallBefore[1];

    await moveBlock(owner, moving.id, { year_number: 2, season: "spring", index: 2 });

    const fallAfter = await column(flowchartId, 2, "fall");
    const springAfter = await column(flowchartId, 2, "spring");
    const springIds = springBefore.map((b) => b.id);

    expect(fallAfter.map((b) => b.id)).toEqual(fallBefore.filter((b) => b.id !== moving.id).map((b) => b.id));
    expect(springAfter.map((b) => b.id)).toEqual([...springIds.slice(0, 2), moving.id, ...springIds.slice(2)]);
    expect(fallAfter.map((b) => b.sort_order)).toEqual(fallAfter.map((_, i) => i));
    expect(springAfter.map((b) => b.sort_order)).toEqual(springAfter.map((_, i) => i));
    expect(identity(springAfter[2])).toEqual(identity(moving));
  });

  it("marks the moved block as user-modified and bumps updated_at", async () => {
    const [first] = await column(flowchartId, 4, "fall");

    await moveBlock(owner, first.id, { year_number: 4, season: "spring", index: 0 });

    const [moved] = await column(flowchartId, 4, "spring");
    expect(moved.id).toBe(first.id);
    expect(moved.is_user_modified).toBe(true);
    // "changed", not "later": instantiation stamps DB time, a move stamps app-server time.
    expect(moved.updated_at).not.toBe(first.updated_at);
  });

  it("returns the moved block at its new position", async () => {
    const [first] = await column(flowchartId, 3, "fall");

    const result = await moveBlock(owner, first.id, { year_number: 5, season: "spring", index: 1 });

    expect(result).toMatchObject({ id: first.id, year_number: 5, season: "spring", sort_order: 1 });
  });

  it("never touches the same user's other flowchart", async () => {
    const before = await allPositions(otherFlowchartId);
    const [first] = await column(flowchartId, 1, "spring");

    await moveBlock(owner, first.id, { year_number: 1, season: "spring", index: 3 });

    expect(await allPositions(otherFlowchartId)).toEqual(before);
  });

  it("keeps the flowchart's block count unchanged across moves", async () => {
    expect(await allPositions(flowchartId)).toHaveLength(43);
  });

  it("returns null for someone else's block and changes nothing", async () => {
    const before = await allPositions(flowchartId);
    const [first] = await column(flowchartId, 1, "fall");

    expect(await moveBlock(stranger, first.id, { year_number: 1, season: "fall", index: 2 })).toBeNull();
    expect(await allPositions(flowchartId)).toEqual(before);
  });

  it("returns null for a non-uuid id instead of a server error", async () => {
    expect(await moveBlock(owner, "not-a-uuid", { year_number: 1, season: "fall", index: 0 })).toBeNull();
  });

  // The tests below use the second flowchart; "never touches" above has already run.

  it("leaves neighbours that shifted to make room as not user-modified (decision 3)", async () => {
    const before = await column(otherFlowchartId, 1, "fall");
    const last = before[before.length - 1];

    await moveBlock(owner, last.id, { year_number: 1, season: "fall", index: 0 });

    const after = await column(otherFlowchartId, 1, "fall");
    const neighbours = after.filter((b) => b.id !== last.id);
    expect(neighbours.map((b) => b.sort_order)).toEqual([1, 2, 3, 4, 5]); // every one of them shifted
    expect(neighbours.every((b) => b.is_user_modified === false)).toBe(true);
  });

  it("refuses to move one row of a multi-term block and changes nothing (decision 5)", async () => {
    const [first] = await column(otherFlowchartId, 2, "fall");
    const { error } = await owner
      .from("flowchart_blocks")
      .update({ span_group_id: crypto.randomUUID() })
      .eq("id", first.id);
    if (error) throw error;
    const before = await allPositions(otherFlowchartId);

    await expect(moveBlock(owner, first.id, { year_number: 2, season: "fall", index: 2 })).rejects.toThrow(
      MoveRejectedError,
    );
    expect(await allPositions(otherFlowchartId)).toEqual(before);
  });
});
