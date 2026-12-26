
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/types/supabase";

type Client = SupabaseClient<Database>;
type Block = Tables<"flowchart_blocks">;

export class ResolveRejectedError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "ResolveRejectedError";
  }
}

export async function resolvePlaceholder(supabase: Client, blockId: string, courseId: string): Promise<Block | null> {
  // fetch the block by id
  // if the block is not found, return null
  const { data, error } = await supabase
    .from("flowchart_blocks")
    .select()
    .eq("id", blockId)
    .maybeSingle();
  if (error) {
    if (error.code === "22P02") {
      return null;
    }
    throw error;
  }
  if (!data) {
    return null;
  }
  if (data.kind !== "placeholder") {
    throw new ResolveRejectedError("Block is not a placeholder");
  }
  const { data: updatedData, error: updateError } = await supabase
    .from("flowchart_blocks")
    .update({
      course_id: courseId,
      is_user_modified: true,
      updated_at: new Date().toISOString(),
    })
    .eq("id", blockId)
    .select()
    .maybeSingle();
  if (updateError) {
    throw updateError;
  }
  return updatedData ?? null;
}