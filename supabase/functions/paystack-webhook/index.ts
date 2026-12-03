import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.7.1";
import { crypto } from "https://deno.land/std@0.177.0/crypto/mod.ts";

serve(async (req) => {
  // 1. Get Environment Variables
  const PAYSTACK_SECRET = Deno.env.get("PAYSTACK_SECRET_KEY");
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // 2. Verify Paystack HMAC Signature (Security Check)
  const signature = req.headers.get("x-paystack-signature");
  const body = await req.text();
  
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(PAYSTACK_SECRET), 
    { name: "HMAC", hash: "SHA-512" }, false, ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const calculatedSig = Array.from(new Uint8Array(mac))
    .map(b => b.toString(16).padStart(2, "0")).join("");

  if (calculatedSig !== signature) {
    return new Response("Invalid signature", { status: 401 });
  }

  const event = JSON.parse(body);
  
  // Only process successful charges
  if (event.event !== "charge.success") {
    return new Response("Event ignored", { status: 200 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const data = event.data;
  const meta = data.metadata || {};

  // 3. Save Payment to Database
  const { data: payment, error: payErr } = await supabase
    .from("payments")
    .insert({
      school_id: meta.school_id,
      student_id: meta.student_id,
      invoice_id: meta.invoice_id || null, // Parent chose this invoice
      paystack_reference: data.reference,
      amount_minor: Math.round(data.amount * 100), // Convert kobo to pesewas
      network: data.channel === "mobile_money" ? "momo" : "card",
      payer_phone: data.authorization?.phone || data.customer?.phone,
      status: "success",
      metadata: data
    })
    .select()
    .single();

  if (payErr) throw payErr;

  // 4. Update Invoice & Create Ledger Entries (Double-Entry Accounting)
  if (payment?.invoice_id) {
    await supabase.rpc("allocate_payment_to_invoice", { 
      p_payment_id: payment.id 
    });
  }

  // 5. Send SMS Confirmation via Arkesel
  const { data: school } = await supabase
    .from("schools")
    .select("arkesel_api_key, arkesel_sender_id")
    .eq("id", payment.school_id)
    .single();
  
  if (school && payment.payer_phone) {
    const amountGHS = (payment.amount_minor / 100).toFixed(2);
    
    await fetch("https://smsc.arkesel.com/sms/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: school.arkesel_api_key,
        to: payment.payer_phone,
        from: school.arkesel_sender_id,
        sms: `Payment of GHS ${amountGHS} received. Ref: ${payment.paystack_reference}. Thank you.`
      })
    });
  }

  return new Response(JSON.stringify({ status: "ok", reference: payment.paystack_reference }), { 
    headers: { "Content-Type": "application/json" } 
  });
});