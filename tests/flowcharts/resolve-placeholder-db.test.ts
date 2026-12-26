import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";
import { instantiateFlowchart } from "@/lib/flowcharts/instantiate";
import { ResolveRejectedError, resolvePlaceholder } from "@/lib/flowcharts/resolve-placeholder";

// Task 9 against the real dev DB, on a CS BS flowchart, as signed-in users
// (publishable key) so RLS applies. Decision 2: resolving a placeholder keeps
// kind = 'placeholder' and gains a course_id; it never becomes kind = 'course'.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

type Client = SupabaseClient<Database>;

let owner: Client;
let stranger: Client;
let flowchartId: string;

async function signedIn(label: string) {
  if (!url || !key) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set (see .env.example)");
  }
  const client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signUp({
    email: `resolve-test-${label}-${Date.now()}@example.com`,
    password: "resolve-test-password-not-real-123!",
  });
  if (error || !data.session) {
    throw new Error(`Sign-up failed to return a session (is "Confirm email" still ON in dev?): ${error?.message}`);
  }
  return { client, userId: data.user!.id };
}

async function courseId(subject: string, number: string): Promise<string> {
  const { data, error } = await owner
    .from("catalog_courses")
    .select("id")
    .eq("subject_code", subject)
    .eq("catalog_number", number)
    .single();
  if (error) throw error;
  return data.id;
}

async function blockByLabel(label: string) {
  const { data, error } = await owner
    .from("flowchart_blocks")
    .select("*")
    .eq("flowchart_id", flowchartId)
    .eq("label", label)
    .limit(1)
    .single();
  if (error) throw error;
  return data;
}

async function blockById(id: string) {
  const { data, error } = await owner.from("flowchart_blocks").select("*").eq("id", id).single();
  if (error) throw error;
  return data;
}

describe("resolvePlaceholder against dev (CS BS)", () => {
  beforeAll(async () => {
    const a = await signedIn("owner");
    owner = a.client;
    stranger = (await signedIn("stranger")).client;

    const { data: program, error: programError } = await owner
      .from("catalog_programs")
      .select("id")
      .eq("slug", "computer-science-bs")
      .single();
    if (programError) throw programError;

    const { data, error } = await owner
      .from("flowcharts")
      .insert({ name: "Task 9 resolve", user_id: a.userId })
      .select("id")
      .single();
    if (error) throw error;
    flowchartId = data.id;
    await instantiateFlowchart(owner, flowchartId, program.id);
  });

  afterAll(async () => {
    await owner.from("flowcharts").delete().eq("id", flowchartId);
  });

  it("fills a placeholder with a course and keeps it a placeholder (Decision 2)", async () => {
    // UWRT-150 carries the "Writing Intensive: First Year" tag in dev.
    const placeholder = await blockByLabel("General Education: First Year Writing (WI)");
    const uwrt150 = await courseId("UWRT", "150");

    const resolved = await resolvePlaceholder(owner, placeholder.id, uwrt150);

    expect(resolved).toMatchObject({
      id: placeholder.id,
      kind: "placeholder",
      course_id: uwrt150,
      label: "General Education: First Year Writing (WI)", // the requirement it satisfies is kept
      is_user_modified: true,
    });
    // Position and credits are untouched.
    expect(resolved).toMatchObject({
      year_number: placeholder.year_number,
      season: placeholder.season,
      sort_order: placeholder.sort_order,
      credits_override: placeholder.credits_override,
    });
  });

  it("refuses to resolve a block that isn't a placeholder, leaving it unchanged", async () => {
    const csci141Block = (
      await owner
        .from("flowchart_blocks")
        .select("*")
        .eq("flowchart_id", flowchartId)
        .eq("course_id", await courseId("CSCI", "141"))
        .single()
    ).data!;

    await expect(resolvePlaceholder(owner, csci141Block.id, await courseId("CSCI", "142"))).rejects.toThrow(
      ResolveRejectedError,
    );
    expect(await blockById(csci141Block.id)).toEqual(csci141Block);
  });

  it("returns null for someone else's block and changes nothing", async () => {
    const placeholder = await blockByLabel("General Education: Global Perspective");

    expect(await resolvePlaceholder(stranger, placeholder.id, await courseId("COMM", "304"))).toBeNull();
    expect(await blockById(placeholder.id)).toEqual(placeholder);
  });

  it("returns null for a non-uuid block id", async () => {
    expect(await resolvePlaceholder(owner, "not-a-uuid", await courseId("COMM", "304"))).toBeNull();
  });

  // Decisions (brief, Task 9 "Decisions"):

  it("allows a course without the slot's Gen Ed tag in v1 (no tag validation yet)", async () => {
    // CSCI-141 is not tagged Artistic. Slots don't record which tag they need
    // (required_attribute_id is null), so v1 can't check without guessing.
    const placeholder = await blockByLabel("General Education: Artistic Perspective");
    const csci141 = await courseId("CSCI", "141");

    const resolved = await resolvePlaceholder(owner, placeholder.id, csci141);

    expect(resolved).toMatchObject({ kind: "placeholder", course_id: csci141 });
  });

  it("overwrites an already-filled placeholder, so the student can change their mind", async () => {
    const placeholder = await blockByLabel("General Education: Ethical Perspective");
    const phil102 = await courseId("PHIL", "102");
    const econ101 = await courseId("ECON", "101");

    await resolvePlaceholder(owner, placeholder.id, phil102);
    const changed = await resolvePlaceholder(owner, placeholder.id, econ101);

    expect(changed).toMatchObject({ kind: "placeholder", course_id: econ101 });
  });

  it("allows filling an Immersion placeholder with any course (no immersion course lists yet)", async () => {
    const placeholder = await blockByLabel("General Education: Immersion 1 (WI)");
    const psyc101 = await courseId("PSYC", "101");

    const resolved = await resolvePlaceholder(owner, placeholder.id, psyc101);

    expect(resolved).toMatchObject({ kind: "placeholder", course_id: psyc101 });
  });

  it("throws for a course id that isn't in the catalog, leaving the block unchanged", async () => {
    // Treated as a data-entry error: non-catalog items belong in custom blocks.
    const placeholder = await blockByLabel("General Education: Social Perspective");
    const missingCourse = "00000000-0000-0000-0000-000000000000";

    await expect(resolvePlaceholder(owner, placeholder.id, missingCourse)).rejects.toThrow();
    expect(await blockById(placeholder.id)).toEqual(placeholder);
  });
});
