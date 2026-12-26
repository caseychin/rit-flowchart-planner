import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { MoveRejectedError, moveBlock, parseMoveTarget } from "@/lib/flowcharts/move-blocks";

// Body: { year_number, season, index }; index is the block's position in the
// destination column after the move (0 = top).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = parseMoveTarget(await request.json().catch(() => null));
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { id } = await params;
  try {
    const block = await moveBlock(supabase, id, parsed.value);
    if (!block) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ block });
  } catch (err) {
    if (err instanceof MoveRejectedError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}
