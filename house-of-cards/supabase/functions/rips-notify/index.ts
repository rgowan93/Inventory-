import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
// House Rips — push every staff device when a customer sends an add-funds or cash-out request.
// The customer's app calls this right after creating the request. We only notify for a
// request that really exists, is still waiting, belongs to that signed-in customer and is
// less than 10 minutes old, so this cannot be used to spam staff.
// Deploy with JWT verification OFF (same as afterpay-checkout). Uses the VAPID secrets
// already saved for the shop's other notifications.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors });
const VAPID_PUBLIC_DEFAULT = "BBB0LbkZgmMqssDZq5kjI5_UFD_5PjBvQUwt-lKx8zRs3TAOjXF5WCL2Jhic732hZAl53OtUTdhiPei_DcSC8Jc";
const money = (c: number) => "$" + ((c || 0) / 100).toFixed(2);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  let body: any = {}; try { body = await req.json(); } catch (_) { /* ignore */ }
  const token = String(body.token || ""), id = Math.round(Number(body.id));
  if (!token || !Number.isFinite(id)) return json({ ok: false, error: "auth" });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: info, error } = await admin.rpc("rips_notify_info", { p_token: token, p_req: id });
  if (error || !info) return json({ ok: false, error: "Could not notify staff." });
  if (!info.ok) return json(info);
  if (info.is_test) return json({ ok: true, sent: 0, test: true });       // staff test accounts do not buzz everyone

  const priv = Deno.env.get("VAPID_PRIVATE") || "";
  const pub = Deno.env.get("VAPID_PUBLIC") || VAPID_PUBLIC_DEFAULT;
  if (!priv) return json({ ok: true, sent: 0, note: "push not configured" });
  const { data: subs } = await admin.from("push_subscriptions").select("endpoint,p256dh,auth").eq("audience", "staff");
  if (!subs || !subs.length) return json({ ok: true, sent: 0 });
  try { webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:staff@houseofcardsftwalton.com", pub, priv); } catch { return json({ ok: true, sent: 0 }); }
  const title = info.kind === "ship" ? "House Rips: shipping payment " + money(info.amount_cents) : info.kind === "add" ? "House Rips: add funds " + money(info.amount_cents) : "House Rips: cash out " + money(info.amount_cents);
  const text = info.kind === "ship" ? info.name + " is paying shipping by Cash App to have cards mailed. Check the money arrived, then confirm."
    : info.kind === "add"
    ? info.name + " says they " + (info.via === "cashapp" ? "sent it by Cash App" : "are paying at the table") + ". Check the money arrived, then confirm."
    : info.name + " wants to cash out at the table.";
  const payload = JSON.stringify({ title, body: text, url: "./rips-staff.html#queue" });
  let sent = 0;
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload); sent++; } catch (_) { /* expired device */ }
  }
  return json({ ok: true, sent });
});
