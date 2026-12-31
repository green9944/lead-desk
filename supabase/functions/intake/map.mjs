// Turns one row of the Google Sheet tracker into a lead for the hub.
const SOURCES = ['Sheet1','Health Check','Website Leads','Stevie Uploads','All Enquiries','FIT + Battery'];
const STATUSES = ['New','Called','Follow-up','Booked','Quotes','No answer','Dead','Deal'];
const SCOTLAND = new Set(['AB','DD','DG','EH','FK','G','HS','IV','KA','KW','KY','ML','PA','PH','TD','ZE']);
const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const text = (v, max = 5000) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const two = n => String(n).padStart(2, '0');
const real = d => { const t = new Date(d + 'T12:00:00Z'); return !isNaN(t) && t.toISOString().slice(0, 10) === d; };

export function day(value) {
  const v = text(value);
  let m = /^(\d{4})-(\d\d)-(\d\d)/.exec(v), d = m ? m[0] : '';
  if (!d && (m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v))) d = m[3] + '-' + two(m[2]) + '-' + two(m[1]);
  if (!d && (m = /(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})/i.exec(v))) d = m[3] + '-' + two(MONTHS.indexOf(m[2].toLowerCase()) + 1) + '-' + two(m[1]);
  return d && real(d) ? d : '';
}
const clock = value => { const m = /\b([01]?\d|2[0-3]):([0-5]\d)/.exec(text(value)); return m ? two(m[1]) + ':' + m[2] : ''; };
// The sheet shows UK time. Find the moment that reads as that time in London, summer or winter.
export function londonToIso(date, time) {
  const guess = new Date(date + 'T' + time + ':00Z');
  const shown = new Intl.DateTimeFormat('en-GB', { timeZone:'Europe/London', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).format(guess);
  const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const ahead = (mins(shown) - mins(time) + 1440) % 1440;
  return new Date(guess.getTime() - ahead * 60000).toISOString();
}
export function details(value) {
  const out = {};
  for (const line of text(value).split('\n')) { const m = /^([^:]{1,90}): ?(.*)$/.exec(line); if (m && !(m[1] in out)) out[m[1].trim().toLowerCase()] = m[2].trim(); }
  return out;
}
function marketing(d) {
  const from = (d.channel || '').toLowerCase();
  if (['fb','ig'].includes(d.platform) || d.campaign_name) return { channel: d.is_organic === 'true' ? 'Other' : 'Meta (Facebook / Instagram)', campaign: d.campaign_name || '' };
  if (from.includes('google ads')) return { channel:'Google Ads', campaign: (/gad_campaignid=(\d+)/.exec(d.page_url || '') || [])[1] || '' };
  if (from.startsWith('organic')) return { channel:'Organic search', campaign:'' };
  if (from.startsWith('direct')) return { channel:'Direct', campaign:'' };
  if (from.startsWith('referral')) return { channel:'Referral', campaign:'' };
  return { channel:'', campaign:'' };
}
export const repId = name => 'sheet-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function mapRow(row, now = new Date()) {
  const key = text(row.key, 250);
  if (!key) return null;
  const channel = SOURCES.includes(text(row.source)) ? text(row.source) : key.split(':')[0];
  if (!SOURCES.includes(channel)) return null;
  const d = details(row.details), at = now.toISOString();
  const received = day(row.received) || day(row.firstImported) || at.slice(0, 10), time = clock(row.received);
  const status = STATUSES.includes(text(row.status)) ? text(row.status) : 'New';
  const postcode = text(row.postcode, 20).toUpperCase().replace(/\s/g, '').replace(/^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/, '$1 $2');
  const ad = marketing(d);
  const source = { identity:key, name:text(row.name, 200), phone:text(row.phone, 50), email:text(row.email, 200), postcode, channel,
    region: SCOTLAND.has((/^[A-Z]+/.exec(postcode) || [''])[0]) ? 'Scotland' : 'Other',
    issue:text(row.enquiry).replaceAll('_', ' '), subject:text(d.subject, 300), received,
    ...(time ? { receivedAt: londonToIso(received, time) } : {}),
    marketingSource:ad.channel, marketingCampaign:ad.campaign.slice(0, 100), details:text(row.details, 8000) };
  const rep = text(row.rep, 50), value = Number(text(row.saleValue).replace(/[£,\s]/g, ''));
  const callback = day(row.callback);
  const booked = status === 'Booked' || !!day(row.appointmentDay);
  const work = { status, notes:text(row.notes), calls:[], history:[{ event:'Added from the Google Sheet', at }],
    callback: status === 'Follow-up' && callback ? { date:callback, time:'' } : null, appointment:null,
    sale: status === 'Deal' && value > 0 ? { rep: rep ? repId(rep) : '', value, date:'' } : null,
    imported:{ booked, visitDay:day(row.appointmentDay) } };
  return { lead:{ kind:'lead', id:key, data:{ id:key, origin:'Tracker', source, work } },
    rep: rep ? { kind:'rep', id:repId(rep), data:{ id:repId(rep), name:rep, active:true } } : null };
}
export function mapRows(rows, now) {
  const reps = new Map(), leads = [];
  let skipped = 0;
  for (const r of rows) { const m = mapRow(r, now); if (!m) { skipped++; continue; } leads.push(m.lead); if (m.rep) reps.set(m.rep.id, m.rep); }
  return { records:[...reps.values(), ...leads], skipped };
}
