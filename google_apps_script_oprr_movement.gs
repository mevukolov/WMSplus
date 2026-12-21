/**
 * Import the movement log from a private, standalone Apps Script project.
 * Use google_apps_script_oprr_movement_manifest.json as appsscript.json.
 * Set OPRR_MOVEMENT_INGEST_SECRET in the project's Script Properties.
 * Run installOprrMovementSync once to authorize, sync, and schedule it.
 */
const OPRR_SPREADSHEET_ID = '1iVG2oGOgIlu4VDQa4OFhr4sZzHuiT4d05PeL051K9ug';
const OPRR_SHEET = 'движение';
const OPRR_TIME_ZONE = 'Europe/Moscow';
const OPRR_INGEST_URL = 'https://bgphllmzmlwurfnbagho.supabase.co/functions/v1/oprr-movement-ingest';
const OPRR_FIELDS = [
  'site', 'route_note', 'vehicle_number', 'arrival', 'departure', 'gate',
  'at_gate', 'carrier', 'empty_pallets', 'status', 'comment',
];

function installOprrMovementSync() {
  syncOprrMovement();
  const triggers = ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === 'syncOprrMovement');
  if (!triggers.length) {
    ScriptApp.newTrigger('syncOprrMovement').timeBased().everyMinutes(15).create();
  }
}

function syncOprrMovement() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const secret = PropertiesService.getScriptProperties().getProperty('OPRR_MOVEMENT_INGEST_SECRET');
    if (!secret) throw new Error('OPRR_MOVEMENT_INGEST_SECRET is missing from Script Properties');

    const readAt = new Date();
    const source = Sheets.Spreadsheets.Values.get(OPRR_SPREADSHEET_ID, "'" + OPRR_SHEET + "'!A:L", {
      valueRenderOption: 'FORMATTED_VALUE',
    });
    const display = (source.values || []).map(row =>
      Array.from({ length: 12 }, (_, col) => String(row[col] ?? '')));
    const rows = oprrMovementRows_(display, Utilities.formatDate(readAt, OPRR_TIME_ZONE, 'yyyy-MM-dd'));
    const response = UrlFetchApp.fetch(OPRR_INGEST_URL, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + secret },
      payload: JSON.stringify({
        source_id: OPRR_SPREADSHEET_ID,
        sheet: OPRR_SHEET,
        read_at: readAt.toISOString(),
        rows,
      }),
      muteHttpExceptions: true,
    });
    if (response.getResponseCode() !== 200 || !JSON.parse(response.getContentText()).ok) {
      throw new Error('OPRR movement import failed (HTTP ' + response.getResponseCode() + ')');
    }
    console.log('OPRR movement rows sent: ' + rows.length);
  } finally {
    lock.releaseLock();
  }
}

function oprrMovementRows_(display, today) {
  if (!display.length) throw new Error('Movement sheet or header is missing');
  const header = display[0].map(value => value.trim().replace(/\s+/g, ' ').toLowerCase());
  if (header[3] !== 'номер' || header[4] !== 'факт прибытия' ||
      header[5] !== 'убытие' || header[8] !== 'перевозчик') {
    throw new Error('Movement sheet columns changed');
  }
  const from = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
  const rows = [];
  let undatedRows = 0;
  for (const cells of display.slice(1)) {
    if (!cells[3].trim()) continue;
    const date = oprrMovementDate_(cells[0]);
    if (!date) {
      undatedRows++;
      continue;
    }
    if (date < from || date > today) continue;
    const row = { movement_date: date };
    OPRR_FIELDS.forEach((field, col) => { row[field] = cells[col + 1].trim(); });
    rows.push(row);
  }
  if (undatedRows) console.warn('OPRR movement rows skipped without a valid date: ' + undatedRows);
  return rows;
}

function oprrMovementDate_(cell) {
  const raw = cell.trim();
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  const iso = local
    ? local[3] + '-' + local[2].padStart(2, '0') + '-' + local[1].padStart(2, '0')
    : raw;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : '';
}
