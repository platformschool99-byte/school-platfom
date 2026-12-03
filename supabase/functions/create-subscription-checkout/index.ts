import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1";

// ==========================================
// CONFIGURATION
// ==========================================
const PLATFORM_BASE_FEE = 100;      // GHS
const WORKER_UNIT_COST = 40;        // GHS per worker

serve(async (req) => {
  // 1. CORS Headers (so frontend can call this)
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 2. Authenticate the School Owner (JWT required)
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: corsHeaders });
    }

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const PLATFORM_PAYSTACK_SECRET = Deno.env.get("PLATFORM_PAYSTACK_SECRET_KEY")!;

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));

    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), { status: 401, headers: corsHeaders });
    }

    // 3. Find the school this owner belongs to
    const { data: guardian, error: guardErr } = await supabase
      .from("guardians")
      .select("school_id, full_name, phone_e164")
      .eq("auth_user_id", user.id)
      .single();

    if (guardErr || !guardian?.school_id) {
      return new Response(JSON.stringify({ error: "School not linked to this account" }), { status: 400, headers: corsHeaders });
    }

    // 4. Parse & validate inputs from the frontend
    const { student_count, worker_count, billing_cycle } = await req.json();

    if (!Number.isInteger(student_count) || student_count < 0) {
      return new Response(JSON.stringify({ error: "Invalid student count" }), { status: 400, headers: corsHeaders });
    }
    if (!Number.isInteger(worker_count) || worker_count < 0) {
      return new Response(JSON.stringify({ error: "Invalid worker count" }), { status: 400, headers: corsHeaders });
    }
    if (billing_cycle !== 1 && billing_cycle !== 3) {
      return new Response(JSON.stringify({ error: "Billing cycle must be 1 (monthly) or 3 (termly)" }), { status: 400, headers: corsHeaders });
    }

    // 5. Calculate the price SECURELY on the server
    // Pull the tier fee from the database function we created earlier
    const { data: studentTierFee, error: feeErr } = await supabase.rpc("get_student_tier_fee", {
      p_student_count: student_count,
    });

    if (feeErr) throw feeErr;

    const monthlyTotal = PLATFORM_BASE_FEE + studentTierFee + (worker_count * WORKER_UNIT_COST);
    const grandTotalGHS = monthlyTotal * billing_cycle;
    const grandTotalPesewas = Math.round(grandTotalGHS * 100); // Paystack uses pesewas

    // 6. Generate a unique reference for this transaction
    const reference = `SUB_${guardian.school_id.slice(0, 8)}_${Date.now()}`;

    // 7. Get the school owner's email for Paystack
    const { data: school } = await supabase
      .from("schools")
      .select("name, code")
      .eq("id", guardian.school_id)
      .single();

    const customerEmail = user.email || `${guardian.school_id}@platform.local`;

    // 8. Create the Paystack transaction (Platform-level)
    const paystackRes = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${PLATFORM_PAYSTACK_SECRET}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: customerEmail,
        amount: grandTotalPesewas,
        currency: "GHS",
        reference: reference,
        metadata: {
          school_id: guardian.school_id,
          billing_cycle: billing_cycle,
          student_count: student_count,
          worker_count: worker_count,
          type: "platform_subscription", // Tells our webhook this is a SaaS payment, not a school fee
        },
        callback_url: `${Deno.env.get("FRONTEND_URL")}/billing/success`,
      }),
    });

    const paystackData = await paystackRes.json();

    if (!paystackData.status) {
      throw new Error(paystackData.message || "Paystack initialization failed");
    }

    // 9. Save a PENDING record in platform_subscriptions
    await supabase.from("platform_subscriptions").insert({
      school_id: guardian.school_id,
      amount_minor: grandTotalPesewas,
      billing_cycle_months: billing_cycle,
      student_count: student_count,
      worker_count: worker_count,
      paystack_reference: reference,
      status: "pending",
    });

    // 10. Return ONLY the payment URL to the frontend (no math exposed)
    return new Response(
      JSON.stringify({
        authorization_url: paystackData.data.authorization_url,
        access_code: paystackData.data.access_code,
        reference: reference,
        amount_display: `GHS ${grandTotalGHS.toFixed(2)}`,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  }
});