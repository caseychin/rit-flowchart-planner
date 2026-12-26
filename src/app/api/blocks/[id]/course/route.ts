import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ResolveRejectedError, resolvePlaceholder } from "@/lib/flowcharts/resolve-placeholder";

// Postgres codes on the update that mean the course_id was bad input:
// 23503 = not in catalog_courses (foreign key), 22P02 = not a uuid.
const BAD_COURSE_CODES = new Set(["23503", "22P02"]);

// Fills a placeholder block with a catalog course. Body: { course_id }.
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

  const body = await request.json().catch(() => null);
  const courseId = body?.course_id;
  if (typeof courseId !== "string" || !courseId) {
    return NextResponse.json({ error: "course_id is required" }, { status: 400 });
  }

  const { id } = await params;
  try {
    const block = await resolvePlaceholder(supabase, id, courseId);
    if (!block) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ block });
  } catch (err) {
    if (err instanceof ResolveRejectedError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    const code = (err as { code?: string }).code;
    if (code && BAD_COURSE_CODES.has(code)) {
      return NextResponse.json({ error: "Course not found in the catalog" }, { status: 400 });
    }
    throw err;
  }
}
