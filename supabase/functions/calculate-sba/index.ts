import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1";

serve(async (req) => {
  const { term_id, school_id } = await req.json();
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  // Fetch scores with boundaries
  const { data: scores } = await supabase
    .from("scores")
    .select(`*, boundaries:grade_boundaries(min_score, max_score, grade_label)`)
    .eq("term_id", term_id)
    .eq("school_id", school_id)
    .not("ca_score", "is", null)
    .not("exam_score", "is", null);

  if (!scores) return new Response("No scores found", { status: 404 });

  const updates = [];
  for (const score of scores) {
    const boundary = score.boundaries.find(
      b => score.total_score >= b.min_score && score.total_score <= b.max_score
    );
    updates.push({ id: score.id, grade_label: boundary?.grade_label || "9" });
  }

  // Batch update grades
  for (const update of updates) {
    await supabase.from("scores").update({ grade_label: update.grade_label }).eq("id", update.id);
  }

  // TODO: Add ranking logic here (Group by class/subject, sort by total_score, update rank_in_class)

  return new Response(JSON.stringify({ processed: updates.length }), { headers: { "Content-Type": "application/json" } });
});