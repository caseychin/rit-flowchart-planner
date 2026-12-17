import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";
import { instantiateFlowchart } from "@/lib/flowcharts/instantiate";

// Task 7 acceptance: instantiate CS BS against the real dev DB as a signed-in
// user (publishable key, like tests/rls-cross-user.test.ts). A signed-in user
// rather than the service role, because the app calls this with the user's
// client — so this also proves RLS lets a user write their own blocks and
// flowchart_programs row. Needs "Confirm email" off in dev (already done).

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

const CS_BS_SLUG = "computer-science-bs";
const CS_BS_SLOT_COUNT = 43;
const CS_BS_TOTAL_CREDITS = 126;

let client: SupabaseClient<Database>;
let userId: string;
let programId: string;
const createdFlowchartIds: string[] = [];

async function newFlowchart(name: string): Promise<string> {
  const { data, error } = await client
    .from("flowcharts")
    .insert({ name, user_id: userId })
    .select("id")
    .single();
  if (error) throw error;
  createdFlowchartIds.push(data.id);
  return data.id;
}

async function blocksOf(flowchartId: string) {
  const { data, error } = await client
    .from("flowchart_blocks")
    .select("kind, source_slot_id, is_user_modified, credits_override, catalog_courses(credits_min)")
    .eq("flowchart_id", flowchartId);
  if (error) throw error;
  return data;
}

describe("instantiateFlowchart: CS BS against dev", () => {
  beforeAll(async () => {
    if (!url || !key) {
      throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set (see .env.example)");
    }
    client = createClient<Database>(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: signUp, error: signUpError } = await client.auth.signUp({
      email: `instantiate-test-${Date.now()}@example.com`,
      password: "instantiate-test-password-not-real-123!",
    });
    if (signUpError || !signUp.session) {
      throw new Error(`Sign-up failed to return a session (is "Confirm email" still ON in dev?): ${signUpError?.message}`);
    }
    userId = signUp.user!.id;

    const { data: program, error: programError } = await client
      .from("catalog_programs")
      .select("id")
      .eq("slug", CS_BS_SLUG)
      .single();
    if (programError) throw programError;
    programId = program.id;
  });

  afterAll(async () => {
    // Blocks and flowchart_programs rows cascade from the flowchart.
    if (createdFlowchartIds.length) {
      await client.from("flowcharts").delete().in("id", createdFlowchartIds);
    }
  });

  it("copies every CS BS slot into a block, totalling 126 credits, and links the program", async () => {
    const flowchartId = await newFlowchart("Task 7 acceptance");

    const result = await instantiateFlowchart(client, flowchartId, programId);
    expect(result).toEqual({ blocksCreated: CS_BS_SLOT_COUNT });

    const blocks = await blocksOf(flowchartId);
    expect(blocks).toHaveLength(CS_BS_SLOT_COUNT);
    expect(blocks.every((b) => b.source_slot_id !== null)).toBe(true);
    expect(new Set(blocks.map((b) => b.source_slot_id)).size).toBe(CS_BS_SLOT_COUNT);
    expect(blocks.every((b) => b.is_user_modified === false)).toBe(true);

    // Course blocks take credits from the catalog; everything else from credits_override.
    const totalCredits = blocks.reduce(
      (sum, b) => sum + Number(b.kind === "course" ? b.catalog_courses?.credits_min : b.credits_override),
      0,
    );
    expect(totalCredits).toBe(CS_BS_TOTAL_CREDITS);

    const { data: links, error: linkError } = await client
      .from("flowchart_programs")
      .select("program_id, role")
      .eq("flowchart_id", flowchartId);
    expect(linkError).toBeNull();
    expect(links).toEqual([{ program_id: programId, role: "primary" }]);

    const { data: flowchart } = await client
      .from("flowcharts")
      .select("template_synced_at")
      .eq("id", flowchartId)
      .single();
    expect(flowchart?.template_synced_at).not.toBeNull();
  });

  it("rejects instantiating onto a flowchart that already has blocks, leaving it unchanged", async () => {
    const flowchartId = await newFlowchart("Task 7 re-instantiate");
    await instantiateFlowchart(client, flowchartId, programId);

    await expect(instantiateFlowchart(client, flowchartId, programId)).rejects.toThrow();
    expect(await blocksOf(flowchartId)).toHaveLength(CS_BS_SLOT_COUNT);
  });

  it("rejects a program id with no requirement slots, writing nothing", async () => {
    const flowchartId = await newFlowchart("Task 7 bad program");
    const unknownProgramId = "00000000-0000-0000-0000-000000000000";

    await expect(instantiateFlowchart(client, flowchartId, unknownProgramId)).rejects.toThrow();
    expect(await blocksOf(flowchartId)).toHaveLength(0);
  });
});
