"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { instantiateFlowchart } from "@/lib/flowcharts/instantiate";

export async function createFlowchart(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const name = (formData.get("name") as string | null)?.trim();
  if (!name) {
    return;
  }

  // user_id comes from the server-side session, never from the client, so a
  // spoofed value in the form can't even be attempted.
  const { data: flowchart, error } = await supabase
    .from("flowcharts")
    .insert({ name, user_id: user.id })
    .select("id")
    .single();

  if (error) {
    throw error;
  }

  // Empty string = "Start blank".
  const programId = (formData.get("programId") as string | null) || null;
  if (programId) {
    try {
      await instantiateFlowchart(supabase, flowchart.id, programId);
    } catch (err) {
      // The flowchart is brand new, so deleting it (blocks/program link cascade)
      // undoes a half-finished instantiation instead of leaving it behind (#15).
      await supabase.from("flowcharts").delete().eq("id", flowchart.id);
      throw err;
    }
  }

  revalidatePath("/flowcharts");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
