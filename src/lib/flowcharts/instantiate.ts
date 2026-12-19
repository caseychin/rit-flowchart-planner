// src/lib/flowcharts/instantiate.ts
import type { Database, Tables, TablesInsert } from "@/types/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";

export function slotsToBlocks(
  slots: Tables<"catalog_requirement_slots">[],
  flowchartId: string,
): TablesInsert<"flowchart_blocks">[] {
  return slots.map((slot) => ({
    flowchart_id: flowchartId,
    year_number: slot.year_number,
    // ingest never writes a null season so "fall" is a safe default
    season: slot.season ?? "fall",
    sort_order: slot.sort_order,
    kind: slot.kind,
    course_id: slot.course_id,
    label: slot.label,
    required_attribute_id: slot.required_attribute_id,
    credits_override: slot.kind === "course" ? null : slot.credits,
    category_hint: slot.category_hint,
    source_slot_id: slot.id,
    is_user_modified: false,
  }));
}

export async function instantiateFlowchart(
  supabase: SupabaseClient<Database>,
  flowchartId: string,
  programId: string,
) {
  const slots = await supabase
    .from("catalog_requirement_slots")
    .select("*")
    .eq("program_id", programId);
  if (slots.error) throw slots.error;

  const { count, error: countError } = await supabase
    .from("flowchart_blocks")
    .select("id", { count: "exact", head: true })
    .eq("flowchart_id", flowchartId);
  if (countError) throw countError;
  if (count && count > 0) {
    throw new Error(`Flowchart ${flowchartId} already has blocks in it`);
  }

  if (slots.data!.length === 0) {
    throw new Error(`No requirement slots found for program ${programId}`);
  }

  const blocks = slotsToBlocks(slots.data!, flowchartId);
  const { error } = await supabase.from("flowchart_blocks").insert(blocks);
  if (error) throw error;

  const { error: programInsertError } = await supabase
    .from("flowchart_programs")
    .insert({ flowchart_id: flowchartId, program_id: programId, role: "primary" });
  if (programInsertError) throw programInsertError;

  const { error: updateError } = await supabase
    .from("flowcharts")
    .update({ template_synced_at: new Date().toISOString() })
    .eq("id", flowchartId);
  if (updateError) throw updateError;

  return { blocksCreated: blocks.length };
}
