import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// House Rips — add funds by card through a Square hosted checkout link.
//   action "create": the signed-in customer asks to add $X. We work out the total with the
//                    card fee, create a Square payment link for it, and return the link.
//   action "verify": after the customer pays (or reopens the app), we ask SQUARE whether the
//                    order was really paid in full. Only then are credits added, exactly once.
// The customer is identified by their House Rips session token; the browser never sees the
// Square access token and can never mark a payment as paid itself.
// Deploy with JWT verification OFF (same as afterpay-checkout).
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors });
const SQV = "2025-01-23";
const SITE = "https://houseofcardsftwalton.com/houserips/";

function sqCfg() {
  const token = (Deno.env.get("SQUARE_ACCESS_TOKEN") || "").trim();
  const env = (Deno.env.get("SQUARE_ENV") || "").trim().toLowerCase();
  const base = env === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";
  const location = (Deno.env.get("SQUARE_LOCATION_ID") || "").trim();
  return { token, base, location };
}
async function sq(path: string, method = "GET", body?: unknown) {
  const { token, base } = sqCfg();
  const r = await fetch(base + path, { method, headers: { Authorization: "Bearer " + token, "Square-Version": SQV, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  let j: any = null; try { j = await r.json(); } catch (_) { /* ignore */ }
  return { ok: r.ok, status: r.status, j };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  let body: any = {}; try { body = await req.json(); } catch (_) { /* ignore */ }
  const token = String(body.token || ""), action = String(body.action || "");
  if (!token) return json({ ok: false, error: "auth" });
  const cfg = sqCfg();
  if (!cfg.token || !cfg.location) return json({ ok: false, error: "Card payments are not set up yet." });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  if (action === "create") {
    const amount = Math.round(Number(body.amount_cents));
    if (!Number.isFinite(amount) || amount <= 0) return json({ ok: false, error: "Enter an amount." });
    const { data: b, error } = await admin.rpc("rips_card_load_begin", { p_token: token, p_amount: amount });
    if (error || !b) return json({ ok: false, error: "Could not start the payment." });
    if (!b.ok) return json(b);
    const res = await sq("/v2/online-checkout/payment-links", "POST", {
      idempotency_key: "hr-load-" + b.id,
      quick_pay: { name: "House Rips credits ($" + (b.amount_cents / 100).toFixed(2) + " + card fee)", price_money: { amount: b.total_cents, currency: "USD" }, location_id: cfg.location },
      checkout_options: { redirect_url: SITE + "?paid=" + b.id, ask_for_shipping_address: false },
      payment_note: "House Rips load " + b.id,
    });
    const link = res.j && res.j.payment_link;
    if (!res.ok || !link || !link.url || !link.order_id) return json({ ok: false, error: "Square could not start the checkout. You were not charged." });
    await admin.rpc("rips_card_load_link", { p_id: b.id, p_order: link.order_id, p_link: link.id });
    return json({ ok: true, id: b.id, url: link.url, amount_cents: b.amount_cents, fee_cents: b.fee_cents, total_cents: b.total_cents });
  }

  if (action === "verify") {
    const id = Math.round(Number(body.id));
    const { data: l, error } = await admin.rpc("rips_card_load_get", { p_token: token, p_id: id });
    if (error || !l) return json({ ok: false, error: "Could not check the payment." });
    if (!l.ok) return json(l);
    if (l.status === "paid") return json({ ok: true, status: "paid", amount_cents: l.amount_cents, credits_cents: l.credits_cents });
    if (!l.order_id) return json({ ok: true, status: "pending" });
    const o = await sq("/v2/orders/" + encodeURIComponent(l.order_id));
    const tenders = (o.j && o.j.order && o.j.order.tenders) || [];
    let paid = 0, fee = 0, payId = "";
    for (const t of tenders) {
      const pid = t.payment_id || t.id; if (!pid) continue;
      const p = await sq("/v2/payments/" + encodeURIComponent(pid));
      const pay = p.j && p.j.payment;
      if (!pay || pay.status !== "COMPLETED" || pay.order_id !== l.order_id) continue;      // must be a finished payment on THIS order
      const refunded = (pay.refunded_money && pay.refunded_money.amount) || 0;
      paid += ((pay.amount_money && pay.amount_money.amount) || 0) - refunded;
      for (const f of (pay.processing_fee || [])) fee += (f.amount_money && f.amount_money.amount) || 0;
      if (!payId) payId = pay.id;
    }
    if (!payId || paid < l.total_cents) return json({ ok: true, status: "pending" });
    const { data: done, error: e2 } = await admin.rpc("rips_card_load_paid", { p_id: id, p_payment: payId, p_paid: paid, p_fee: fee });
    if (e2 || !done) return json({ ok: false, error: "Paid, but credits could not be added yet. Reopen House Rips in a minute." });
    return json(done);
  }
  return json({ ok: false, error: "Unknown action." });
});
