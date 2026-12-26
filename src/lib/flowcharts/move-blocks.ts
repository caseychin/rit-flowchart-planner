import type { SupabaseClient } from "@supabase/supabase-js";
import { Constants, type Database, type Tables } from "@/types/supabase";

type Client = SupabaseClient<Database>;
type TermSeason = Database["public"]["Enums"]["term_season"];
type Block = Tables<"flowchart_blocks">;

export interface BlockPosition {
  id: string;
  year_number: number;
  season: TermSeason;
  sort_order: number;
  flowchart_id: string;
  kind: Block["kind"];
}

export interface MoveTarget {
  year_number: number;
  season: TermSeason;
  index: number;
}

/** A move that can't be done as asked (bad position, span-grouped block). Maps to a 400. */
export class MoveRejectedError extends Error {}

const TERM_SEASONS: readonly string[] = Constants.public.Enums.term_season;

export function parseMoveTarget(body: unknown): { value: MoveTarget } | { error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { error: "Body must be a JSON object" };
  }
  const { year_number, season, index } = body as Record<string, unknown>;
  if (typeof year_number !== "number" || !Number.isInteger(year_number) || year_number < 1) {
    return { error: "year_number must be a positive integer" };
  }
  if (typeof season !== "string" || !TERM_SEASONS.includes(season)) {
    return { error: `season must be one of: ${TERM_SEASONS.join(", ")}` };
  }
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return { error: "index must be a non-negative integer" };
  }
  return { value: { year_number, season: season as TermSeason, index } };
}

function byPosition(a: BlockPosition, b: BlockPosition): number {
  return a.sort_order - b.sort_order || a.id.localeCompare(b.id);
}

/**
 * Given the blocks currently in the source column and the target col, return only rows with 
 * position changes, with their new year/season/sort_order. Every column it touches
 * comes out numbered 0..n-1.
 */
export function planMove(
  source: BlockPosition[], // blocks in the moved block's current column
  target: BlockPosition[] | null, // null = moving within the same column
  blockId: string,
  to: MoveTarget,
): BlockPosition[] {
  const moving = source.find((b) => b.id === blockId);
  if (!moving) throw new Error(`Block ${blockId} not found in source column`);

  const remaining = source.filter((b) => b.id !== blockId).sort(byPosition);
  const destination = target === null ? remaining : target.filter((b) => b.id !== blockId).sort(byPosition);

  if (!Number.isInteger(to.index) || to.index < 0 || to.index > destination.length) {
    throw new MoveRejectedError(`Invalid index ${to.index} for a column that will hold ${destination.length + 1} blocks`);
  }

  const finalDestination = [...destination];
  finalDestination.splice(to.index, 0, { ...moving, year_number: to.year_number, season: to.season });

  // Within a column only the destination exists; across columns the source
  // also has to close the gap the moved block left.
  const finalColumns = target === null ? [finalDestination] : [remaining, finalDestination];

  const original = new Map([...source, ...(target ?? [])].map((b) => [b.id, b]));
  const changed: BlockPosition[] = [];
  for (const column of finalColumns) {
    column.forEach((block, i) => {
      const before = original.get(block.id)!;
      if (before.sort_order !== i || before.year_number !== block.year_number || before.season !== block.season) {
        changed.push({ ...block, sort_order: i });
      }
    });
  }
  return changed;
}

const POSITION_COLUMNS = "id, year_number, season, sort_order, flowchart_id, kind";

async function loadColumn(
  supabase: Client,
  flowchartId: string,
  year: number,
  season: TermSeason,
): Promise<BlockPosition[]> {
  const { data, error } = await supabase
    .from("flowchart_blocks")
    .select(POSITION_COLUMNS)
    .eq("flowchart_id", flowchartId) // only this flowchart, not the user's others
    .eq("year_number", year)
    .eq("season", season);
  if (error) throw error;
  return data;
}

/**
 * Moves a block to `to.index` in the (to.year_number, to.season) column of its
 * own flowchart. Returns the block at its new position, or null if it doesn't exist 
 */
export async function moveBlock(supabase: Client, blockId: string, to: MoveTarget): Promise<Block | null> {
  const { data: moving, error: movingError } = await supabase
    .from("flowchart_blocks")
    .select("id, year_number, season, sort_order, flowchart_id, kind, span_group_id")
    .eq("id", blockId)
    .maybeSingle();
  if (movingError) {
    if (movingError.code === "22P02") return null; // invalid UUID, treat as not found
    throw movingError;
  }
  if (!moving) return null;
  // Moving one row of a multi-term block would split it. Nothing creates span
  // groups yet; when something does, move the whole group instead (Task 8c).
  if (moving.span_group_id) {
    throw new MoveRejectedError("Blocks that span several terms can't be moved yet");
  }

  const sameColumn = moving.year_number === to.year_number && moving.season === to.season;
  const source = await loadColumn(supabase, moving.flowchart_id, moving.year_number, moving.season);
  const target = sameColumn ? null : await loadColumn(supabase, moving.flowchart_id, to.year_number, to.season);

  const changed = planMove(source, target, blockId, to);
  const now = new Date().toISOString();

  const results = await Promise.all(
    changed.map((b) =>
      supabase
        .from("flowchart_blocks")
        .update({
          year_number: b.year_number,
          season: b.season,
          sort_order: b.sort_order,
          ...(b.id === blockId && { is_user_modified: true, updated_at: now }),
        })
        .eq("id", b.id),
    ),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;

  const { data: moved, error: movedError } = await supabase
    .from("flowchart_blocks")
    .select("*")
    .eq("id", blockId)
    .single();
  if (movedError) throw movedError;
  return moved;
}
