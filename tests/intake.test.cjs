const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../model.js');
const load = () => import('../supabase/functions/intake/map.mjs');
const row = extra => ({key:'Health Check:abc:1',status:'New',received:'08 Nov 2026 10:08',name:'Test Person',phone:'+447700900001',email:'',postcode:'eh39dr',
  source:'Health Check',enquiry:'not_been_checked_in_years',notes:'NA 09/11',details:'platform: fb\nis_organic: false\ncampaign_name: Free check\nsubject: FW: Moneypenny - Test',...extra});
test('dates and UK times',async()=>{
  const {day,londonToIso}=await load();
  assert.deepEqual(['2026-11-13','12/11/2026','Fri, 13 Nov 2026','08 Nov 2026 10:08','31/02/2026','soon'].map(day),['2026-11-13','2026-11-12','2026-11-13','2026-11-08','','']);
  assert.equal(londonToIso('2026-11-08','10:08'),'2026-11-08T10:08:00.000Z');
  assert.equal(londonToIso('2026-07-08','00:08'),'2026-07-07T23:08:00.000Z');
});
test('every kind of sheet row becomes a record the app accepts',async()=>{
  const {mapRows}=await load();
  const {records,skipped}=mapRows([row(),
    row({key:'Health Check:b:1',status:'Booked',appointmentDay:'2026-11-13'}),
    row({key:'Health Check:c:1',status:'Booked',postcode:''}),
    row({key:'Health Check:d:1',status:'Deal',rep:'Adam',saleValue:'£2,500.00'}),
    row({key:'Health Check:e:1',status:'Deal'}),
    row({key:'Health Check:f:1',status:'Follow-up',callback:'Fri, 13 Nov 2026'}),
    row({key:'',name:'no key'}),row({key:'Other:1',source:'Elsewhere'})]);
  assert.equal(skipped,2);
  const s={...M.seed('2026-12-04'),items:[],rota:[],blocks:[],adSpend:[],reps:records.filter(r=>r.kind==='rep').map(r=>r.data)};
  s.items=records.filter(r=>r.kind==='lead').map(r=>r.data);
  M.validate(s);
  const [a,b,,d,,f]=s.items;
  assert.equal(a.source.postcode,'EH3 9DR');assert.equal(a.source.region,'Scotland');
  assert.equal(a.source.marketingSource,'Meta (Facebook / Instagram)');assert.equal(a.source.marketingCampaign,'Free check');
  assert.equal(b.work.imported.visitDay,'2026-11-13');
  assert.equal(s.reps.find(r=>r.id===d.work.sale.rep).name,'Adam');assert.equal(d.work.sale.value,2500);
  assert.equal(f.work.callback.date,'2026-11-13');
  const ads=M.adsReport(s,'2026-11-01','2026-11-30','2026-12-31')[0];
  assert.deepEqual([ads.leads,ads.appointments,ads.deals],[6,2,1]);
});
