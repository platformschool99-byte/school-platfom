import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1";

serve(async (req) => {
  // 1. Security: Check for Authorization Header (JWT)
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  
  // Initialize Supabase client with Service Role
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  // 2. Verify the JWT Token to get the User ID
  const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
  
  if (authError || !user) {
    return new Response(JSON.stringify({ error: "Invalid token" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }

  // 3. Find the Guardian linked to this Auth User
  const { data: guardian, error: guardErr } = await supabase
    .from("guardians")
    .select("id, school_id, full_name")
    .eq("auth_user_id", user.id)
    .single();

  if (guardErr || !guardian) {
    return new Response(JSON.stringify({ error: "Guardian profile not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  }

  // 4. Fetch Students linked to this Guardian
  const { data: students, error: studErr } = await supabase
    .from("students")
    .select(`
      id, 
      student_id, 
      first_name, 
      last_name, 
      current_class_level,
      invoices (
        id, 
        invoice_number, 
        description, 
        amount_minor, 
        paid_minor, 
        status, 
        due_date
      ),
      scores (
        id,
        term_id,
        subject_id,
        ca_score,
        exam_score,
        total_score,
        grade_label,
        rank_in_class
      )
    `)
    .eq("guardian_id", guardian.id);

  if (studErr) {
    return new Response(JSON.stringify({ error: studErr.message }), { status: 500, headers: { "Content-Type": "application/json" } });
  }

  // 5. Return the data to the frontend
  return new Response(JSON.stringify({ 
    guardian: guardian.full_name, 
    students: students 
  }), { 
    headers: { "Content-Type": "application/json" } 
  });
});