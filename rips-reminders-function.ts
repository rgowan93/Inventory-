import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// House Rips — day-30 email: "your stored card(s) will be sold back for credits in 7 days".
// Called once a day by the database scheduler (and when staff open the staff page). It emails
// each customer whose stored cards have just passed 30 days, one email per customer, then
// marks those cards as reminded so nobody is emailed twice.
// It only ever sends reminders that are genuinely due, so calling it extra times is harmless.
// Needs two secrets in Supabase → Edge Functions → Secrets:
//   RESEND_API_KEY   — from resend.com (never paste it anywhere else)
//   RIPS_EMAIL_FROM  — optional, e.g.  House Rips <noreply@houseofcardsftwalton.com>
// Deploy with JWT verification OFF.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors });
const SITE = "https://houseofcardsftwalton.com/houserips/";

/* EMAIL-BUILDER-START (plain JavaScript on purpose, so it can be tested outside Supabase) */
function buildEmail(c) {
  var money = function (v) { v = Math.round(Number(v) || 0); return "$" + Math.floor(v / 100).toLocaleString("en-US") + "." + String(v % 100).padStart(2, "0"); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (ch) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]; }); };
  var day = function (d) { return new Date(d).toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", month: "long", day: "numeric", year: "numeric" }); };
  var first = String(c.name || "").trim().split(/\s+/)[0] || "there";
  var n = c.cards.length, one = n === 1;
  var earliest = c.cards.reduce(function (a, k) { return !a || new Date(k.sell_on) < new Date(a) ? k.sell_on : a; }, null);
  var total = c.cards.reduce(function (a, k) { return a + Number(k.buyback_cents || 0); }, 0);
  var subject = one ? "Your stored House Rips card: please choose within 7 days" : "Your " + n + " stored House Rips cards: please choose within 7 days";
  var lines = c.cards.map(function (k) { return "  - " + (k.name || "Card") + " (value " + money(k.value_cents) + ", sells back for " + money(k.buyback_cents) + " in credits) - automatic sale on " + day(k.sell_on); });
  var text = [
    "Hello " + first + ",",
    "",
    "Thank you for playing House Rips. We are writing with a friendly reminder about " + (one ? "a card" : n + " cards") + " you have stored with us.",
    "",
    (one ? "This card has" : "These cards have") + " now been stored for 30 days:",
    "",
    lines.join("\n"),
    "",
    "Stored cards are held for 30 days, followed by 7 days to decide what you would like to do. If we do not hear from you, our system will automatically sell " + (one ? "the card" : "the cards") + " back for credits starting " + day(earliest) + ". " + (one ? "That would add " : "Together that would add ") + money(total) + " to your House Rips credits.",
    "",
    "To keep " + (one ? "your card" : "your cards") + ", please do one of the following before then:",
    "",
    "  1. Request to redeem. Open House Rips, go to My Cards and tap Redeem. You can have the card shipped to you, or pick it up at a House of Cards show. Shipping is paid per card by Cash App: $6.72 for cards worth up to $50, $9.72 for $51 to $200, $14.72 for over $200 to $500, and $29.72 for cards over $500. We source each card when you redeem it, so please allow up to 4 weeks, depending on the market and availability, before it ships or is ready for pickup. A card you have asked to redeem is never sold automatically.",
    "  2. Sell it back for credits now. In My Cards, tap Sell to add the credits to your balance right away.",
    "",
    "Open House Rips: " + SITE,
    "",
    "If you have any questions, or need help signing in, please see us at the House of Cards table or contact us through houseofcardsftwalton.com. We are always glad to help.",
    "",
    "Thank you for being a valued customer.",
    "",
    "Kind regards,",
    "The House of Cards team",
    "houseofcardsftwalton.com",
  ].join("\n");
  var rows = c.cards.map(function (k) {
    return '<tr><td style="padding:12px 14px;border-bottom:1px solid #e6e8ef;font-size:15px;color:#1b2033"><strong>' + esc(k.name || "Card") + '</strong><br><span style="color:#5c6480;font-size:13px">Value ' + money(k.value_cents) + " &middot; sells back for " + money(k.buyback_cents) + ' in credits</span></td><td style="padding:12px 14px;border-bottom:1px solid #e6e8ef;font-size:13px;color:#5c6480;text-align:right;white-space:nowrap">Automatic sale<br><strong style="color:#1b2033">' + esc(day(k.sell_on)) + "</strong></td></tr>";
  }).join("");
  var html = '<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f8;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f8;padding:24px 12px"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e6e8ef">' +
    '<tr><td style="background:#0b0d14;padding:22px 26px;color:#ffffff;font-size:20px;font-weight:800;letter-spacing:.5px">HOUSE <span style="color:#ffc233">RIPS</span><div style="font-size:12px;font-weight:400;color:#aeb5cf;margin-top:2px">by House of Cards</div></td></tr>' +
    '<tr><td style="padding:26px;color:#1b2033;font-size:15px;line-height:1.6">' +
    "<p style=\"margin:0 0 14px\">Hello " + esc(first) + ",</p>" +
    '<p style="margin:0 0 14px">Thank you for playing House Rips. We are writing with a friendly reminder about ' + (one ? "a card" : n + " cards") + " you have stored with us.</p>" +
    '<p style="margin:0 0 10px">' + (one ? "This card has" : "These cards have") + " now been stored for 30 days:</p>" +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e6e8ef;border-radius:10px;border-collapse:separate;margin:0 0 16px">' + rows + "</table>" +
    '<p style="margin:0 0 14px">Stored cards are held for 30 days, followed by 7 days to decide what you would like to do. If we do not hear from you, our system will <strong>automatically sell ' + (one ? "the card" : "the cards") + " back for credits starting " + esc(day(earliest)) + "</strong>. " + (one ? "That would add " : "Together that would add ") + "<strong>" + money(total) + "</strong> to your House Rips credits.</p>" +
    '<p style="margin:0 0 8px">To keep ' + (one ? "your card" : "your cards") + ", please do one of the following before then:</p>" +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">' +
    '<tr><td style="padding:12px 14px;background:#fff8e1;border-radius:10px;font-size:15px"><strong>1. Request to redeem.</strong> Open House Rips, go to <strong>My Cards</strong> and tap <strong>Redeem</strong>. You can have the card <strong>shipped to you</strong>, or pick it up at a House of Cards show. Shipping is paid per card by Cash App: $6.72 for cards worth up to $50, $9.72 for $51 to $200, $14.72 for over $200 to $500, and $29.72 for cards over $500. We source each card when you redeem it, so please allow <strong>up to 4 weeks</strong>, depending on the market and availability, before it ships or is ready for pickup. A card you have asked to redeem is never sold automatically.</td></tr><tr><td style="height:8px"></td></tr>' +
    '<tr><td style="padding:12px 14px;background:#eafaf1;border-radius:10px;font-size:15px"><strong>2. Sell it back for credits now.</strong> In <strong>My Cards</strong>, tap <strong>Sell</strong> to add the credits to your balance right away.</td></tr></table>' +
    '<p style="margin:0 0 20px;text-align:center"><a href="' + SITE + '" style="display:inline-block;background:#ffc233;color:#1a1200;text-decoration:none;font-weight:800;padding:13px 26px;border-radius:10px">Open House Rips</a></p>' +
    '<p style="margin:0 0 14px">If you have any questions, or need help signing in, please see us at the House of Cards table or contact us through houseofcardsftwalton.com. We are always glad to help.</p>' +
    '<p style="margin:0 0 14px">Thank you for being a valued customer.</p>' +
    '<p style="margin:0">Kind regards,<br><strong>The House of Cards team</strong></p>' +
    '</td></tr><tr><td style="padding:16px 26px;background:#f7f8fb;color:#8a91a8;font-size:12px;line-height:1.5">You are receiving this because you have cards stored in your House Rips account. houseofcardsftwalton.com</td></tr>' +
    "</table></td></tr></table></body></html>";
  return { subject: subject, text: text, html: html };
}
/* EMAIL-BUILDER-END */

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const key = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const from = (Deno.env.get("RIPS_EMAIL_FROM") || "House Rips <noreply@houseofcardsftwalton.com>").trim();
  // Staff-only test: send one sample reminder to an address staff typed, and report exactly what the email service said.
  let body: any = {}; try { body = await req.json(); } catch (_) { body = {}; }
  if (body && body.test_to) {
    const { data: okStaff } = await admin.rpc("staff_ok", { p_user: String(body.user || ""), p_pass: String(body.pass || "") });
    if (okStaff !== true) return json({ ok: false, error: "Staff sign-in needed." });
    const to = String(body.test_to).trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) || to.length > 200) return json({ ok: false, error: "Enter a valid email address." });
    if (!key) return json({ ok: false, error: "The email key is not saved yet. In Supabase, open Edge Functions, then Secrets, and add a secret named exactly RESEND_API_KEY." });
    const sellOn = new Date(Date.now() + 7 * 86400000).toISOString();
    const m = buildEmail({ name: "Test Customer", email: to, cards: [{ id: 0, name: "Sample card (this is only a test)", value_cents: 2500, buyback_cents: 2000, sell_on: sellOn }] });
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject: "[TEST] " + m.subject, html: m.html, text: m.text }) });
      const t = await r.text(); let msg = t; try { msg = JSON.parse(t).message || t; } catch (_) { /* keep text */ }
      return r.ok ? json({ ok: true, from }) : json({ ok: false, error: "The email service said: " + String(msg).slice(0, 300), status: r.status, from });
    } catch (_) { return json({ ok: false, error: "Could not reach the email service." }); }
  }
  const { data: due, error } = await admin.rpc("rips_reminders_due");
  if (error || !due) return json({ ok: false, error: "Could not read reminders." });
  if (!key) return json({ ok: true, sent: 0, waiting: due.length, note: "Email is not set up yet (RESEND_API_KEY missing)." });
  let sent = 0, failed = 0;
  for (const c of due as any[]) {
    const m = buildEmail(c);
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [c.email], subject: m.subject, html: m.html, text: m.text }) });
      if (r.ok) { await admin.rpc("rips_reminders_mark", { p_ids: c.cards.map((k: any) => k.id) }); sent++; } else failed++;     // only marked once it really went out
    } catch (_) { failed++; }
  }
  return json({ ok: true, sent, failed });
});
