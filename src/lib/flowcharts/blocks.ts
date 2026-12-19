import type { SupabaseClient } from "@supabase/supabase-js";
import { Constants, type Database, type Tables } from "@/types/supabase";

type Client = SupabaseClient<Database>;
type Block = Tables<"flowchart_blocks">;
type BlockStatus = Database["public"]["Enums"]["block_status"];
type TermSeason = Database["public"]["Enums"]["term_season"];

// Fields a user can edit on any block without touching position or identity
// Position (reorder/move) and span groups are separate 
export interface BlockPatch {
  notes?: string | null;
  status?: BlockStatus;
  credit_source?: string | null;
}

export interface CustomBlockInput {
  label: string;
  year_number: number;
  season: TermSeason;
  credits: number | null;
}

type Parsed<T> = { value: T } | { error: string };

const PATCH_KEYS = new Set(["notes", "status", "credit_source"]);
const BLOCK_STATUSES: readonly string[] = Constants.public.Enums.block_status;
const TERM_SEASONS: readonly string[] = Constants.public.Enums.term_season;
const MAX_CREDITS = 999.9; // flowchart_blocks.credits_override is numeric(4,1)

// "" and whitespace clear a text field rather than storing blank text.
function optionalText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  return value.trim() || null;
}

function isObject(body: unknown): body is Record<string, unknown> {
  return typeof body === "object" && body !== null && !Array.isArray(body);
}

export function parseBlockPatch(body: unknown): Parsed<BlockPatch> {
  if (!isObject(body)) return { error: "Body must be a JSON object" };

  const keys = Object.keys(body);
  const unknown = keys.filter((k) => !PATCH_KEYS.has(k));
  if (unknown.length) return { error: `Cannot update field(s): ${unknown.join(", ")}` };
  if (keys.length === 0) return { error: "Nothing to update" };

  const patch: BlockPatch = {};
  for (const key of ["notes", "credit_source"] as const) {
    if (!(key in body)) continue;
    const text = optionalText(body[key]);
    if (text === undefined) return { error: `${key} must be a string or null` };
    patch[key] = text;
  }
  if ("status" in body) {
    if (typeof body.status !== "string" || !BLOCK_STATUSES.includes(body.status)) {
      return { error: `status must be one of: ${BLOCK_STATUSES.join(", ")}` };
    }
    patch.status = body.status as BlockStatus;
  }
  return { value: patch };
}

export function parseCustomBlockInput(body: unknown): Parsed<CustomBlockInput> {
  if (!isObject(body)) return { error: "Body must be a JSON object" };

  const label = typeof body.label === "string" ? body.label.trim() : "";
  if (!label) return { error: "label is required" };

  const year = body.year_number;
  if (typeof year !== "number" || !Number.isInteger(year) || year < 1) {
    return { error: "year_number must be a positive integer" };
  }

  if (typeof body.season !== "string" || !TERM_SEASONS.includes(body.season)) {
    return { error: `season must be one of: ${TERM_SEASONS.join(", ")}` };
  }

  const credits = body.credits ?? null;
  if (
    credits !== null &&
    (typeof credits !== "number" || !Number.isFinite(credits) || credits < 0 || credits > MAX_CREDITS)
  ) {
    return { error: `credits must be a number from 0 to ${MAX_CREDITS}, or omitted` };
  }

  return { value: { label, year_number: year, season: body.season as TermSeason, credits } };
}

// Postgres codes that mean "no such row for this user" rather than a server
// fault: a non-uuid id, or RLS rejecting a write to someone else's flowchart.
const NOT_FOUND_CODES = new Set(["22P02", "42501"]);

/** Returns the updated block, or null if it doesn't exist or isn't the caller's. */
export async function updateBlock(
  supabase: Client,
  blockId: string,
  patch: BlockPatch,
): Promise<Block | null> {
  const { data, error } = await supabase
    .from("flowchart_blocks")
    // Any user edit marks the block, so a future template sync leaves it alone
    // instead of overwriting the student's notes/status.
    .update({ ...patch, is_user_modified: true, updated_at: new Date().toISOString() })
    .eq("id", blockId)
    .select()
    .maybeSingle();
  if (error) {
    if (NOT_FOUND_CODES.has(error.code)) return null;
    throw error;
  }
  return data;
}

/**
 * Adds a custom block at the end of its (year, season) column.
 * Returns null if the flowchart doesn't exist or isn't the caller's.
 */
export async function createCustomBlock(
  supabase: Client,
  flowchartId: string,
  input: CustomBlockInput,
): Promise<Block | null> {
  const { data: last, error: lastError } = await supabase
    .from("flowchart_blocks")
    .select("sort_order")
    .eq("flowchart_id", flowchartId)
    .eq("year_number", input.year_number)
    .eq("season", input.season)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lastError) {
    if (NOT_FOUND_CODES.has(lastError.code)) return null;
    throw lastError;
  }

  // shortcut: two simultaneous creates in one column can get the same sort_order;
  // harmless until reorder logic assumes uniqueness, then renumber on move.
  const { data, error } = await supabase
    .from("flowchart_blocks")
    .insert({
      flowchart_id: flowchartId,
      kind: "custom",
      label: input.label,
      year_number: input.year_number,
      season: input.season,
      sort_order: last ? last.sort_order + 1 : 0,
      credits_override: input.credits,
    })
    .select()
    .single();
  if (error) {
    if (NOT_FOUND_CODES.has(error.code)) return null;
    throw error;
  }
  return data;
}

/** Returns false if the block doesn't exist or isn't the caller's. */
export async function deleteBlock(supabase: Client, blockId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("flowchart_blocks")
    .delete()
    .eq("id", blockId)
    .select("id");
  if (error) {
    if (NOT_FOUND_CODES.has(error.code)) return false;
    throw error;
  }
  return data.length > 0;
}
