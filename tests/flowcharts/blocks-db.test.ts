import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";
import { createCustomBlock, deleteBlock, updateBlock } from "@/lib/flowcharts/blocks";

// Block CRUD against the real dev DB as two signed-in users (publishable key,
// like tests/rls-cross-user.test.ts), so RLS is exercised rather than bypassed.
// Needs "Confirm email" off in dev (already done).

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

let owner: SupabaseClient<Database>;
let stranger: SupabaseClient<Database>;
let flowchartId: string;

async function signedIn(label: string) {
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set (see .env.example)");
  }
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signUp({
    email: `blocks-test-${label}-${Date.now()}@example.com`,
    password: "blocks-test-password-not-real-123!",
  });
  if (error || !data.session) {
    throw new Error(`Sign-up failed to return a session (is "Confirm email" still ON in dev?): ${error?.message}`);
  }
  return { client, userId: data.user!.id };
}

const prague = { label: "Study Abroad - Prague", year_number: 3, season: "spring" as const, credits: 12 };

describe("block CRUD against dev", () => {
  beforeAll(async () => {
    const a = await signedIn("owner");
    owner = a.client;
    stranger = (await signedIn("stranger")).client;

    const { data, error } = await owner
      .from("flowcharts")
      .insert({ name: "Task 8 block CRUD", user_id: a.userId })
      .select("id")
      .single();
    if (error) throw error;
    flowchartId = data.id;
  });

  afterAll(async () => {
    await owner.from("flowcharts").delete().eq("id", flowchartId);
  });

  it("appends custom blocks to the end of their column", async () => {
    const first = await createCustomBlock(owner, flowchartId, prague);
    const second = await createCustomBlock(owner, flowchartId, { ...prague, label: "Research", credits: null });
    const otherColumn = await createCustomBlock(owner, flowchartId, { ...prague, season: "fall" });

    expect(first).toMatchObject({ kind: "custom", label: "Study Abroad - Prague", credits_override: 12, sort_order: 0, source_slot_id: null });
    expect(second).toMatchObject({ sort_order: 1, credits_override: null });
    expect(otherColumn).toMatchObject({ sort_order: 0 });
  });

  it("updates notes and status and marks the block as user-modified", async () => {
    const block = await createCustomBlock(owner, flowchartId, { ...prague, year_number: 4 });

    const updated = await updateBlock(owner, block!.id, { notes: "apply by Oct 1", status: "completed" });

    expect(updated).toMatchObject({ notes: "apply by Oct 1", status: "completed", is_user_modified: true });
    // "changed", not "later": the insert stamps DB time, the update stamps app-server time.
    expect(updated!.updated_at).not.toBe(block!.updated_at);
  });

  it("deletes a block, then reports it missing on a second delete", async () => {
    const block = await createCustomBlock(owner, flowchartId, { ...prague, year_number: 5 });

    expect(await deleteBlock(owner, block!.id)).toBe(true);
    expect(await deleteBlock(owner, block!.id)).toBe(false);
  });

  it("treats a non-uuid id as not found instead of a server error", async () => {
    expect(await updateBlock(owner, "not-a-uuid", { notes: "x" })).toBeNull();
    expect(await deleteBlock(owner, "not-a-uuid")).toBe(false);
    expect(await createCustomBlock(owner, "not-a-uuid", prague)).toBeNull();
  });

  it("does not let another user read, edit, delete or add to someone else's blocks", async () => {
    const block = await createCustomBlock(owner, flowchartId, { ...prague, year_number: 1 });

    expect(await updateBlock(stranger, block!.id, { notes: "hijacked" })).toBeNull();
    expect(await deleteBlock(stranger, block!.id)).toBe(false);
    expect(await createCustomBlock(stranger, flowchartId, prague)).toBeNull();

    const { data } = await owner.from("flowchart_blocks").select("notes").eq("id", block!.id).single();
    expect(data?.notes).toBeNull();
  });
});
