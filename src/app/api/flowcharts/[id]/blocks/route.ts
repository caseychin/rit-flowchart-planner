import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createCustomBlock, parseCustomBlockInput } from "@/lib/flowcharts/blocks";

// Creates custom block. Course and placeholder blocks come from instantiation
export async function POST(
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

  const parsed = parseCustomBlockInput(await request.json().catch(() => null));
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { id } = await params;
  const block = await createCustomBlock(supabase, id, parsed.value);
  if (!block) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ block }, { status: 201 });
}
