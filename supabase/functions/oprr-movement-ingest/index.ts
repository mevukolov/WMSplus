import { timingSafeEqual } from "node:crypto";
import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE_ID = "1iVG2oGOgIlu4VDQa4OFhr4sZzHuiT4d05PeL051K9ug";
const SOURCE_SHEET = "движение";
const SECRET = Deno.env.get("OPRR_MOVEMENT_INGEST_SECRET") ?? "";
const encoder = new TextEncoder();
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const fields = [
  "site", "route_note", "vehicle_number", "arrival", "departure", "gate",
  "at_gate", "carrier", "empty_pallets", "status", "comment",
] as const;

function authorized(header: string): boolean {
  const expected = encoder.encode(`Bearer ${SECRET}`);
  const received = encoder.encode(header);
  return Boolean(SECRET) && received.length === expected.length && timingSafeEqual(received, expected);
}

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 });
  if (!authorized(request.headers.get("authorization") ?? "")) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  let payload;
  try {
    const body = await request.text();
    if (body.length > 4_000_000) return Response.json({ error: "snapshot_too_large" }, { status: 413 });
    payload = JSON.parse(body);
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const readAt = typeof payload?.read_at === "string" ? new Date(payload.read_at) : new Date(NaN);
  if (payload?.source_id !== SOURCE_ID || payload?.sheet !== SOURCE_SHEET ||
      !Number.isFinite(readAt.getTime()) ||
      !Array.isArray(payload.rows) || payload.rows.length > 10_000) {
    return Response.json({ error: "invalid_snapshot" }, { status: 400 });
  }

  const rows = [];
  for (const [index, raw] of payload.rows.entries()) {
    if (!isDate(raw?.movement_date) || typeof raw.vehicle_number !== "string" || !raw.vehicle_number.trim() ||
        !fields.every((field) => raw[field] === undefined || (typeof raw[field] === "string" && raw[field].length <= 50_000))) {
      return Response.json({ error: "invalid_row", row: index + 1 }, { status: 400 });
    }
    rows.push({
      movement_date: raw.movement_date,
      ...Object.fromEntries(fields.map((field) => [field, raw[field]?.trim() ?? ""])),
    });
  }

  const { error } = await supabase.rpc("wms_replace_oprr_movement", {
    p_source_read_at: readAt.toISOString(),
    p_rows: rows,
  });
  if (error) {
    console.error("OPRR movement snapshot failed", error.code);
    return Response.json({ error: "snapshot_rejected" }, { status: 500 });
  }
  const { error: incidentError } = await supabase.rpc("wms_queue_oprr_incident_notifications", {
    p_source_read_at: readAt.toISOString(),
  });
  if (incidentError) console.error("OPRR incident notification queue failed", incidentError.code);
  return Response.json({ ok: true, rows: rows.length });
});
