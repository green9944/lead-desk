/**
 * Sends leads from the "Personal Lead Tracker" sheet to the Lead desk app.
 * It only reads the sheet. The app ignores any lead it already has.
 *
 * Set up once: paste into its own new project at script.google.com, run startLeadDesk and allow it. Keep it apart from the
 * tracker sheet's own script, so nothing here can interrupt the tracker's refresh.
 * The first run makes a private key that stays in this script's properties, and logs its fingerprint. Put the fingerprint in
 * supabase/functions/intake/index.ts, deploy that function, then run startLeadDesk again. Never share the key itself.
 */
const LEAD_DESK_ADDRESS = 'https://ezwvzxrttusmfouebsav.supabase.co/functions/v1/intake';
const LEAD_TRACKER_ID = '1eJYmkyfFvefZUgBuL2eodfpyH0tviD48q9s1IFntcys';
const LEAD_DESK_BATCH = 200;

function startLeadDesk() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('LEAD_DESK_KEY')) {
    const key = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('LEAD_DESK_KEY', key);
    console.log('Lead desk fingerprint: ' + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key).map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''));
    return;
  }
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sendToLeadDesk').forEach(t => ScriptApp.deleteTrigger(t));
  props.deleteProperty('LEAD_DESK_SENT');
  sendToLeadDesk();
  ScriptApp.newTrigger('sendToLeadDesk').timeBased().everyMinutes(1).create();
}

function sendToLeadDesk() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    const book = SpreadsheetApp.openById(LEAD_TRACKER_ID);
    const table = (name, headerRow) => {
      const sheet = book.getSheetByName(name);
      if (!sheet || sheet.getLastRow() <= headerRow) return [];
      const [head, ...rows] = sheet.getRange(headerRow, 1, sheet.getLastRow() - headerRow + 1, sheet.getLastColumn()).getDisplayValues();
      return rows.filter(r => r[0]).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
    };
    const keyed = rows => new Map(rows.map(r => [r['Lead key'], r]));
    const records = table('_Records', 4);
    // Remember a fingerprint of the leads already sent, so quiet minutes send nothing.
    const mark = key => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, key)).slice(0, 6);
    const sent = new Set();
    if (props.getProperty('LEAD_DESK_SENT')) for (let i = 0, v; (v = props.getProperty('leadDeskSent' + i)); i++) v.match(/.{6}/g).forEach(m => sent.add(m));
    const fresh = records.filter(r => !sent.has(mark(r['Lead key'])));
    if (!fresh.length) return;
    const visits = keyed(table('_Appointments', 1)), sales = keyed(table('_Sales', 1)), calls = keyed(table('_FollowUps', 1));
    const rows = fresh.map(r => {
      const k = r['Lead key'], visit = visits.get(k) || {}, sale = sales.get(k) || {}, call = calls.get(k) || {};
      return { key: k, status: r['Status'], received: r['Received'], firstImported: r['First imported'], name: r['Name'], phone: r['Phone'], email: r['Email'],
        postcode: r['Postcode'], source: r['Source'], enquiry: r['Enquiry'], notes: r['My notes'], details: r['All source details'],
        appointmentDay: visit['Appointment day'], rep: sale['Sales rep'], saleValue: sale['Sale value (£)'], callback: call['Call back on'] };
    });
    for (let i = 0; i < rows.length; i += LEAD_DESK_BATCH) {
      const res = UrlFetchApp.fetch(LEAD_DESK_ADDRESS, { method: 'post', contentType: 'application/json',
        headers: { 'x-intake-key': props.getProperty('LEAD_DESK_KEY') }, payload: JSON.stringify({ rows: rows.slice(i, i + LEAD_DESK_BATCH) }), muteHttpExceptions: true });
      if (res.getResponseCode() !== 200) throw new Error('Lead desk refused the leads: ' + res.getResponseCode() + ' ' + res.getContentText());
      rows.slice(i, i + LEAD_DESK_BATCH).forEach(r => sent.add(mark(r.key)));
    }
    const all = [...sent].join('');
    let n = 0;
    for (; n * 8400 < all.length; n++) props.setProperty('leadDeskSent' + n, all.slice(n * 8400, (n + 1) * 8400));
    props.deleteProperty('leadDeskSent' + n);
    props.setProperty('LEAD_DESK_SENT', 'yes');
  } finally {
    lock.releaseLock();
  }
}
