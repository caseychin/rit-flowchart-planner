import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { deleteBlock, parseBlockPatch, updateBlock } from "@/lib/flowcharts/blocks";

type Params = { params: Promise<{ id: string }> };

async function signedInClient() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? supabase : null;
}

export async function PATCH(request: Request, { params }: Params) {
  const supabase = await signedInClient();
  if (!supabase) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = parseBlockPatch(await request.json().catch(() => null));
  if ("error" in parsed) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const { id } = await params;
  const block = await updateBlock(supabase, id, parsed.value);
  if (!block) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ block });
}

export async function DELETE(_request: Request, { params }: Params) {
  const supabase = await signedInClient();
  if (!supabase) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!(await deleteBlock(supabase, id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return new NextResponse(null, { status: 204 });
}
