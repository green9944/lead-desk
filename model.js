'use strict';
const Model = (() => {
  const sources = ['Sheet1', 'Health Check', 'Website Leads', 'Stevie Uploads', 'All Enquiries', 'FIT + Battery'];
  const origins = ['Tracker', 'Data', 'Existings'];
  const statuses = ['New', 'Called', 'Follow-up', 'Booked', 'Quotes', 'No answer', 'Dead', 'Deal', 'Trash'];
  const key = 'lr-renewables-trial-v1';
  const locale = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  function london(at = new Date()) {
    const p = Object.fromEntries(locale.formatToParts(new Date(at)).map(x => [x.type, x.value]));
    return {date: [p.year, p.month, p.day].join('-'), time: p.hour + ':' + p.minute};
  }
  const iso = d => d.toISOString().slice(0, 10);
  function add(date, days) {
    const d = new Date(date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return iso(d);
  }
  function periods(date) {
    const d = new Date(date + 'T12:00:00Z');
    const day = d.getUTCDay();
    const mon = add(date, -((day + 6) % 7));
    const fri = add(date, -((day + 2) % 7));
    const first = date.slice(0,7) + '-01';
    const last = iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)));
    return [
      {name:'Today', start:date, end:date, from:date, to:date},
      {name:'This week', start:mon, end:add(mon,6), from:fri, to:add(fri,6), cycle:add(fri,3)},
      {name:'This month', start:first, end:last, from:first, to:last}
    ];
  }
  let actor = '';
  const setActor = name => { actor = name || ''; };
  const by = () => actor ? {by:actor} : {};
  const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
  const normal = value => String(value ?? '').toLowerCase().replace(/\s/g,'');
  const phone = value => String(value ?? '').replace(/\D/g,'').replace(/^(?:0044|44)(?=\d{10}$)/,'0');
  const minutes = time => Number(time.slice(0,2))*60 + Number(time.slice(3));
  const asTime = n => String(Math.floor(n/60)).padStart(2,'0') + ':' + String(n%60).padStart(2,'0');
  const validDate = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && iso(new Date(d)) === d;
  const validTime = t => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  const validPostcode = p => /^[a-z]{1,2}\d[a-z\d]?\d[a-z]{2}$/i.test(normal(p));
  const active = s => s.items.filter(x => x.work.status !== 'Trash');
  function duplicates(s, lead) {
    return lead.origin === 'Tracker' ? active(s).filter(x => x.id !== lead.id && x.origin === 'Tracker' &&
      ((phone(lead.source.phone) && phone(lead.source.phone) === phone(x.source.phone)) ||
       (normal(lead.source.email) && normal(lead.source.email) === normal(x.source.email)))) : [];
  }
  // Same matching rule as duplicates(), worked out once for a whole list of leads.
  function duplicateIds(s) {
    const seen = new Map(), out = new Set();
    for (const x of active(s)) {
      if (x.origin !== 'Tracker') continue;
      for (const k of [phone(x.source.phone) && 'p' + phone(x.source.phone), normal(x.source.email) && 'e' + normal(x.source.email)]) {
        if (!k) continue;
        if (seen.has(k)) { out.add(x.id); out.add(seen.get(k)); } else seen.set(k, x.id);
      }
    }
    return out;
  }
  const scottish = new Set(['AB','DD','DG','EH','FK','G','HS','IV','KA','KW','KY','ML','PA','PH','TD','ZE']);
  const regionOf = postcode => scottish.has((/^[a-z]+/i.exec(normal(postcode))||[''])[0].toUpperCase()) ? 'Scotland' : 'Other';
  function due(callback, now = london()) {
    if (!callback) return '';
    if (callback.date < now.date || (callback.date === now.date && callback.time && callback.time < now.time)) return 'Overdue';
    return callback.date === now.date ? 'Due today' : '';
  }
  function bump(s, lead, event, details = {}) {
    lead.work.history.push({event, at:new Date().toISOString(), ...by(), ...details});
  }
  function call(s, lead, outcome, callback, at = new Date().toISOString()) {
    if (!['No answer','Spoke to them','Need to call back','Wants quote'].includes(outcome)) throw Error('Choose a call outcome.');
    if (outcome === 'Need to call back' && (!validDate(callback?.date) || (callback.time && !validTime(callback.time)))) throw Error('Choose a valid callback date and time.');
    lead.work.calls.push({at, outcome, ...by(), ...(outcome === 'Need to call back' ? {callback} : {})});
    const status = {'Spoke to them':'Called','Need to call back':'Follow-up','Wants quote':'Quotes'}[outcome];
    if (status && !['Deal','Trash'].includes(lead.work.status)) {
      lead.work.status = status;
      lead.work.callback = status === 'Follow-up' ? callback : null;
    }
  }
  function conflicts(s, leadId, booking) {
    const absolute = (date, time) => Date.parse(date + 'T00:00:00Z') / 60000 + minutes(time);
    const start = absolute(booking.date, booking.time);
    return active(s).filter(x => x.id !== leadId && x.work.appointment?.state === 'Scheduled' && x.work.appointment.rep === booking.rep)
      .filter(x => {
        const b = x.work.appointment;
        const other = absolute(b.date, b.time);
        return start < other+120 && other < start+120;
      });
  }
  const modes = ['Unplanned','Working','Off'];
  const dayEnd = time => time==='24:00' || validTime(time);
  const validSpan = (start,end) => validTime(start) && dayEnd(end) && start<end;
  const rotaFor = (s,rep,date) => (s.rota||[]).find(r=>r.rep===rep&&r.date===date);
  function saveRota(s,rep,monday,days) {
    if(!s.reps.some(r=>r.id===rep&&r.active) || !validDate(monday) ||
      periods(monday)[1].start!==monday || days.length!==7) throw Error('Choose a rep and a valid week.');
    const rows=days.map((day,i)=>{
      if(!modes.includes(day.mode) || (day.mode==='Working'&&!validSpan(day.start,day.end)))
        throw Error('Working hours must have an end time after the start.');
      return {rep,date:add(monday,i),mode:day.mode,start:day.mode==='Working'?day.start:'',end:day.mode==='Working'?day.end:''};
    }).filter(r=>r.mode!=='Unplanned');
    s.rota=(s.rota||[]).filter(r=>r.rep!==rep||r.date<monday||r.date>add(monday,6)).concat(rows);
  }
  function saveBlock(s,block) {
    if(!s.reps.some(r=>r.id===block.rep&&r.active) || !validDate(block.date) ||
      !validSpan(block.start,block.end) || typeof block.reason!=='string' || block.reason.length>100)
      throw Error('Choose a rep, date and a valid time block.');
    s.blocks=(s.blocks||[]).filter(b=>b.id!==block.id).concat({...block,id:block.id||id()});
  }
  function availability(s,booking) {
    const start=minutes(booking.time), end=start+120;
    const segments=[{date:booking.date,start,end:Math.min(1440,end)}];
    if(end>1440) segments.push({date:add(booking.date,1),start:0,end:end-1440});
    return segments.flatMap(part=>{
      const plan=rotaFor(s,booking.rep,part.date);
      const clashing=(s.blocks||[]).filter(b=>b.rep===booking.rep&&b.date===part.date&&
        part.start<minutes(b.end)&&minutes(b.start)<part.end);
      const warnings=clashing.map(b=>({key:JSON.stringify(b),label:(b.reason||'Blocked')+' ('+b.start+'–'+b.end+' on '+b.date+')'}));
      if(plan?.mode==='Off') warnings.push({key:'off:'+part.date,label:'rep off on '+part.date});
      if(plan?.mode==='Working' && (part.start<minutes(plan.start)||part.end>minutes(plan.end)))
        warnings.push({key:'hours:'+part.date+':'+plan.start+'-'+plan.end,label:'outside working hours ('+plan.start+'–'+plan.end+' on '+part.date+')'});
      return warnings;
    });
  }
  // In-house leads are worked on by the office instead of a rep. Finished ones sit in Deal or Dead like any other.
  const inHouse = x => Boolean(x.work.inHouse) && !['Dead','Deal','Trash'].includes(x.work.status);
  function setInHouse(s, lead, on) {
    if (Boolean(lead.work.inHouse) === on) return;
    const b = lead.work.appointment;
    if (on && b?.state === 'Scheduled' && b.date >= london().date) throw Error('This lead has a visit booked with a rep. Cancel the appointment first.');
    if (on) lead.work.inHouse = true; else delete lead.work.inHouse;
    bump(s, lead, on ? 'Moved to In house' : 'Moved back to rep leads');
  }
  function book(s, lead, booking, override = false, at = new Date().toISOString()) {
    if (!validDate(booking.date) || !validTime(booking.time) || !s.reps.some(r => r.id === booking.rep && (r.active || lead.work.appointment?.rep === r.id))) throw Error('Choose a valid date, time and rep.');
    if (booking.booker && !s.bookers.some(b => b.id === booking.booker && (b.active || lead.work.appointment?.booker === b.id))) throw Error('Choose an active booker.');
    if (!override && conflicts(s, lead.id, booking).length) throw Error('This appointment or its travel time overlaps another booking.');
    if (!override && availability(s,booking).length) throw Error('This appointment or its travel time overlaps time the rep is unavailable.');
    setInHouse(s, lead, false);
    const previous = lead.work.appointment;
    const reschedule = previous?.state === 'Scheduled';
    const created = reschedule ? previous.created : at;
    lead.work.appointment = {...booking, state:'Scheduled', created};
    lead.work.status = lead.work.sale ? 'Deal' : 'Booked';
    lead.work.callback = null;
    bump(s, lead, reschedule ? 'Rescheduled' : 'Booked', {appointment:{...lead.work.appointment}, ...(override ? {override:true} : {})});
  }
  function endBooking(s, lead, state) {
    if (lead.work.appointment?.state !== 'Scheduled' || !['Cancelled','No-show'].includes(state)) throw Error('No scheduled appointment.');
    lead.work.appointment.state = state;
    if (lead.work.status === 'Booked') lead.work.status = 'Called';
    bump(s, lead, state, {appointment:{...lead.work.appointment}});
  }
  function sell(s, lead, sale) {
    if (!validDate(sale.date) || !(s.reps.some(r => r.id === sale.rep && (r.active || [lead.work.appointment?.rep, lead.work.sale?.rep].includes(r.id))) || (sale.rep === '' && lead.work.inHouse)) ||
      !Number.isFinite(sale.value) || sale.value <= 0) throw Error('Enter a sale date, rep and positive sale value.');
    bump(s, lead, lead.work.sale ? 'Sale edited' : 'Deal won', {sale:{...sale}});
    lead.work.sale = sale;
    lead.work.status = 'Deal';
    lead.work.callback = null;
  }
  function trash(s, lead) {
    if (lead.work.status === 'Trash') return;
    lead.work.previous = lead.work.status;
    lead.work.status = 'Trash';
    bump(s, lead, 'Moved to Trash');
  }
  function restore(s, lead) {
    if (lead.work.status !== 'Trash') return;
    lead.work.status = lead.work.previous || 'New';
    delete lead.work.previous;
    bump(s, lead, 'Restored');
  }
  function create(origin, source, status = 'New') {
    return {id:id(), origin, source, work:{status, notes:'', calls:[], history:[], callback:null, appointment:null, sale:null}};
  }
  const marketingSources=['Meta (Facebook / Instagram)','Google Ads','Organic search','Referral','Direct','Other'];
  const paidSources=marketingSources.slice(0,2);
  const services=['Solar installation','Battery retrofit','Solar and battery','Repair','Health check / servicing','Bird proofing'];
  function marketing(lead) {
    return lead.work.marketing || {
      channel:lead.source.marketingSource||'',
      campaign:lead.source.marketingCampaign||''
    };
  }
  const groupKey = (channel,campaign) => JSON.stringify([channel.trim().toLowerCase(),campaign.trim().toLowerCase()]);
  const spendKey = entry => entry.date+'|'+groupKey(entry.channel,entry.campaign);
  function saveSpend(s, entry, previous='') {
    const {date,channel,campaign,value}=entry;
    if(!validDate(date)||!paidSources.includes(channel)||typeof campaign!=='string'||campaign.length>100||
      !Number.isFinite(value)||value<0||value>Number.MAX_SAFE_INTEGER/100) throw Error('Enter a valid date, ad platform and spend of £0 or more.');
    const rows=s.adSpend||[];
    const key=spendKey(entry);
    if(rows.some(r=>spendKey(r)===key&&spendKey(r)!==previous)) throw Error('Spend is already recorded for that date and campaign. Edit the existing entry.');
    s.adSpend=rows.filter(r=>spendKey(r)!==previous).concat(entry);
  }
  function adsReport(s, from, to, asOf=london().date) {
    const byCampaign=new Map();
    function group(channel,campaign) {
      const key=groupKey(channel,campaign);
      if(!byCampaign.has(key)) byCampaign.set(key,{channel,campaign,leads:0,appointments:0,deals:0,revenue:0,spend:null});
      return byCampaign.get(key);
    }
    for(const x of active(s)) {
      if(x.origin!=='Tracker'||x.source.received<from||x.source.received>to)continue;
      const {channel,campaign}=marketing(x);
      const r=group(channel,campaign);
      r.leads++;
      if(x.work.imported?.booked||x.work.history.some(e=>e.event==='Booked'&&e.appointment&&london(e.appointment.created).date<=asOf))r.appointments++;
      if(x.work.sale&&x.work.sale.date<=asOf){r.deals++;r.revenue+=x.work.sale.value;}
    }
    for(const entry of s.adSpend||[]) {
      if(entry.date<from||entry.date>to)continue;
      const r=group(entry.channel,entry.campaign);
      r.spend=(r.spend??0)+Math.round(entry.value*100);
    }
    return [...byCampaign.values()].map(r=>{
      const spend=r.spend===null?null:r.spend/100;
      return {...r,spend,cpa:spend!==null&&r.appointments?spend/r.appointments:null,
        cpd:spend!==null&&r.deals?spend/r.deals:null};
    }).sort((a,b)=>Number(paidSources.includes(b.channel))-Number(paidSources.includes(a.channel))||
      (a.channel||'Unknown').localeCompare(b.channel||'Unknown')||a.campaign.localeCompare(b.campaign));
  }
  function report(s, p, origin = '') {
    const all = active(s);
    const inRange = (d, a, b) => d >= a && d <= b;
    const leads = all.filter(x => x.origin === 'Tracker' && inRange(x.source.received,p.start,p.end));
    const deals = all.filter(x => x.work.sale && (!origin || x.origin === origin) && inRange(x.work.sale.date,p.start,p.end));
    const bookings = all.flatMap(x => x.work.history.filter(e => e.event === 'Booked' && e.appointment)
      .map(e => e.appointment)).filter(b => inRange(london(b.created).date,p.from,p.to));
    const sum = rows => rows.reduce((v,x)=>v+x.work.sale.value,0);
    const house = deals.filter(x=>x.work.inHouse&&!x.work.sale.rep);
    return {leads:leads.length, deals:deals.length, value:sum(deals), bookings:bookings.length,
      bookers:[...new Set(bookings.map(b=>b.booker || ''))].map(id=>({id,n:bookings.filter(b=>(b.booker || '')===id).length})),
      origins:origins.map(o=>{const rows=deals.filter(x=>x.origin===o);return {name:o,n:rows.length,value:sum(rows)};}),
      reps:s.reps.map(r=>{const rows=deals.filter(x=>x.work.sale.rep===r.id);return {name:r.name,n:rows.length,value:sum(rows)};}).concat(house.length?{name:'In house',n:house.length,value:sum(house)}:[]),
      sources:sources.map(name=>{
        const rows=leads.filter(x=>x.source.channel===name);
        const n=rows.filter(x=>x.work.sale && x.work.sale.date <= p.end).length;
        return {name,n,total:rows.length,rate:rows.length ? n/rows.length : null};
      })
    };
  }
  const person = (id,name) => ({id,name,active:true});
  function submissionTime(lead) {
    const {receivedAt, identity, channel} = lead.source;
    if (receivedAt) return london(receivedAt).time;
    // Older copies of the built-in demo have only the date.
    if (channel && /^seed-\d+$/.test(identity)) return demoTime(Number(identity.slice(5)));
    return '';
  }
  const demoTime = i => asTime(9 * 60 + (i * 37) % 490);
  const postcodeOrder = new Intl.Collator('en-GB', {numeric:true});
  // When the solar was installed: what the team typed, otherwise what the customer told us. Forms often give a range,
  // so this is a label plus the first and last year it could mean. Nothing known is null.
  const span = (label, lo, hi = lo) => ({label, lo, hi});
  function installAnswer(lead) {
    const m = /^(?=[^:\n]*install)(?=[^:\n]*(?:when|year|date))[^:\n]{1,90}:[ \t]*(.*)$/im.exec(lead.source.details || '');
    return m ? m[1].replaceAll('_', ' ').trim() : '';
  }
  function installedFromLead(lead) {
    const last = Number(lead.source.received.slice(0, 4));
    const ok = y => y >= 1980 && y <= last;
    const answer = installAnswer(lead).toLowerCase();
    const years = (answer.match(/\b(?:19|20)\d\d\b/g) || []).map(Number);
    if (years.length && years.every(ok)) {
      const [a, b] = years;
      if (years.length === 2 && a < b) return span(a + '–' + b, a, b);
      if (years.length === 1) {
        if (/before|prior|pre/.test(answer)) return span('Before ' + a, 0, a - 1);
        if (/after|since/.test(answer)) return span('After ' + a, a + 1, last);
        if (/later|onwards|newer/.test(answer)) return span(a + ' or later', a, last);
        return span(String(a), a);
      }
    }
    if (!years.length) {
      let m = /^(?:0?[1-9]|1[0-2])\/(\d\d)$/.exec(answer);
      if (m && ok(2000 + Number(m[1]))) return span(String(2000 + Number(m[1])), 2000 + Number(m[1]));
      m = /^(?:about |around |approx\.? |roughly )?(\d{1,2}) ?(?:years?|yrs?) (?:ago|old)$/.exec(answer);
      const y = last - (m ? Number(m[1]) : answer === 'last year' ? 1 : NaN);
      if (ok(y)) return span('About ' + y, y);
    }
    const said = /\binstalled\D{0,25}\b((?:19|20)\d\d)\b/i.exec(lead.source.issue || '');
    // A year that matches the enquiry's own is more likely to be a plan than a past installation.
    return said && ok(Number(said[1])) && Number(said[1]) < last ? span(said[1], Number(said[1])) : null;
  }
  function installed(lead) {
    const typed = lead.work.installed;
    return typed === undefined ? installedFromLead(lead) : typed ? span(typed, Number(typed)) : null;
  }
  const validInstalled = v => v === '' || /^\d{4}$/.test(v) && Number(v) >= 1980 && Number(v) <= 2100;
  // Typing a year, or leaving it blank, replaces the customer's answer. Undefined goes back to it.
  function setInstalled(s, lead, value) {
    if (value !== undefined && (!validInstalled(value) || Number(value) > Number(london().date.slice(0, 4)))) throw Error('Enter a year from 1980 to this year, or leave it blank.');
    if (lead.work.installed === value) return;
    if (value === undefined) delete lead.work.installed; else lead.work.installed = value;
    bump(s, lead, value ? 'Installation year set to ' + value : value === '' ? 'Installation year cleared' : 'Installation year set back to the customer’s answer');
  }
  // Dates are the UK day the enquiry was submitted, both ends included. Appointments added by hand were never submitted.
  function filterLeads(rows, {from = '', to = '', year = ''} = {}) {
    return rows.filter(x => {
      if ((from || to) && (x.origin !== 'Tracker' || (from && x.source.received < from) || (to && x.source.received > to))) return false;
      if (!year) return true;
      const i = installed(x);
      return year === 'none' ? !i : Boolean(i) && i.lo <= Number(year) && i.hi >= Number(year);
    });
  }
  function sortLeads(rows, order) {
    const newest = (a,b) => b.source.received.localeCompare(a.source.received) ||
      (a.source.receivedAt && b.source.receivedAt ? Date.parse(b.source.receivedAt)-Date.parse(a.source.receivedAt) :
        submissionTime(b).localeCompare(submissionTime(a)));
    if (order === 'installed-new' || order === 'installed-old') {
      const way = order === 'installed-new' ? -1 : 1, year = new Map(rows.map(x => [x, installed(x)]));
      return [...rows].sort((a,b) => {
        const i = year.get(a), j = year.get(b);
        return !i || !j ? Number(!i) - Number(!j) || newest(a,b) : way * (i.lo - j.lo || i.hi - j.hi) || newest(a,b);
      });
    }
    return [...rows].sort((a,b) => (order === 'postcode' ?
      postcodeOrder.compare(normal(a.source.postcode),normal(b.source.postcode)) : 0) || newest(a,b));
  }
  function findPostcode(rows, query) {
    const value = normal(query);
    return rows.filter(x=>normal(x.source.postcode).startsWith(value));
  }
  function incoming(s, at = new Date()) {
    const date = london(at).date;
    const i = s.serial++;
    const source = create('Tracker',{identity:'synthetic-'+i, name:'Demo Enquiry '+i, channel:sources[i%sources.length],
      postcode:i%2 ? 'EH3 9DR' : 'LS1 4AP', region:i%2 ? 'Scotland':'Other', phone:'07700900'+String(i%1000).padStart(3,'0'),
      email:'enquiry'+i+'@example.invalid', issue:'Interested in solar panels and battery storage. Prefers an afternoon call.',
      subject:'Solar enquiry', received:date, receivedAt:new Date(at).toISOString()});
    s.items.unshift(source);
    return source;
  }
  function seed(date = london().date) {
    const s = {version:1, items:[], rota:[], blocks:[], adSpend:[], reps:['Ali','Ben','Mike','Ryan','Martin','Adam','Chris'].map((n,i)=>person('rep'+i,n)),
      bookers:[person('main','Main user'),person('director','Director')], persona:'main', mute:false, automatic:false, alerts:[], serial:100};
    const names=['Alex Rowan','Sam Taylor','Morgan Reed','Casey Ellis','Jamie Brooks','Riley Hall','Avery Quinn','Jordan West','Drew Green','Charlie Lane','Robin Wells','Emery Park','Taylor Ash','Kris Shore','Lou Flynn','Max Lake','Sasha Moon','Sid Vale'];
    const places=['LS1 4AP','EH3 9DR','M1 2WD','G2 1DU','CF10 1EP','BS1 6QF'];
    const issues=['Battery retrofit for existing solar array','Solar and storage quote for a detached property','Health check on an older inverter','Wants to compare battery options','Asked about an installation survey','FIT customer looking to add storage'];
    const [today, week, month] = periods(date);
    const offsets=[date,date,date,date,date,date,date,week.start,week.start,week.start,month.start,month.start,add(date,-12),add(date,-18),date,date,date,date];
    const queue=['New','New','Called','Follow-up','Quotes','No answer','Dead','Booked','Booked','Booked','Booked','Booked','New','New','New','Booked','Booked','New'];
    function stamp(d) {return d+'T12:00:00Z';}
    names.forEach((name,i)=>{
      const place=places[i%6];
      const lead=create('Tracker',{identity:'seed-'+i,name,channel:sources[i%6],postcode:place,region:[1,3].includes(i%6)?'Scotland':'Other',
        phone:'07700900'+String(i).padStart(3,'0'),email:'lead'+i+'@example.invalid',issue:issues[i%6],
        subject:i%6===4?'Money Penny phone enquiry':'Solar enquiry',received:offsets[i]},queue[i]);
      s.items.push(lead);
      if ([7,8,9,10,11,15,16].includes(i)) {
        const day=i===15?add(date,1):i===16?add(date,1):date;
        const booking={date:day,time:['09:00','11:00','14:00'][i%3],rep:'rep'+i%7,booker:i%3?'main':'director'};
        book(s,lead,booking,true,stamp(i%2?today.from:week.from));
      }
      if ([9,10,11].includes(i)) sell(s,lead,{rep:'rep'+i%7,value:[8450,11900,6750][i-9],date:i===9?date:i===10?week.start:month.start});
      if (i===2) ['No answer','Spoke to them'].forEach((outcome,j)=>call(s,lead,outcome,null,date+'T'+(j?'11:20':'08:00')+':00Z'));
      if (i===3) call(s,lead,'Need to call back',{date,time:''},stamp(date));
      if (i===4) {call(s,lead,'Wants quote',null,stamp(date));lead.work.notes='Existing inverter. Ask for a photo of the current setup and where the customer would like the battery.';}
      if (i===17) lead.source.phone=s.items[0].source.phone;
    });
    ['Data','Existings','Data','Existings'].forEach((origin,i)=>{
      const lead=create(origin,{identity:'external-'+i,name:['Demo Customer','Returning Customer','Demo Referral','Existing FIT Customer'][i], postcode:places[i],received:date});
      s.items.push(lead);
      book(s,lead,{date:i===3?date:add(date,1),time:i===3?'10:00':'13:00',rep:'rep'+i,booker:i%2?'main':''},true,stamp(date));
      if (i<2) sell(s,lead,{date:i?week.start:date,rep:'rep'+i,value:i?4200:7300});
    });
    // Explicit synthetic attribution for demonstrating the Ads data report.
    const attribution=[
      [9,'Google Ads','Battery retrofit','Battery retrofit',230.50],
      [10,'Meta (Facebook / Instagram)','Solar and battery','Solar and battery',175],
      [11,'Google Ads','Repair enquiries','Repair',86]
    ];
    for(const [index,channel,campaign,service,value] of attribution) {
      const x=s.items[index];
      x.source.marketingSource=channel;
      x.source.marketingCampaign=campaign;
      x.work.service=service;
      saveSpend(s,{date:x.source.received,channel,campaign,value});
    }
    return s;
  }
  const row = x => x && typeof x==='object' && !Array.isArray(x);
  const string = x => typeof x==='string';
  const stamp = x => string(x) && Number.isFinite(Date.parse(x));
  function validate(s) {
    const people = list => Array.isArray(list) && list.every(p=>row(p) && string(p.id) && p.id && string(p.name) && p.name.trim() && typeof p.active==='boolean') &&
      new Set(list.map(p=>p.id)).size===list.length;
    if (!row(s) || s.version!==1 || !people(s.reps) || !people(s.bookers) ||
      !['main','director'].includes(s.persona) || typeof s.mute!=='boolean' || typeof s.automatic!=='boolean' ||
      !Array.isArray(s.alerts) || !Number.isSafeInteger(s.serial) || s.serial<100 || !Array.isArray(s.items)) throw Error('Choose a version 1 demo export.');
    const rep = id => s.reps.some(p=>p.id===id);
    if (s.rota===undefined) s.rota=[];
    if (s.blocks===undefined) s.blocks=[];
    if (!Array.isArray(s.rota) || !s.rota.every(r=>row(r)&&rep(r.rep)&&validDate(r.date)&&
      (r.mode==='Off' || r.mode==='Working'&&validSpan(r.start,r.end))) ||
      new Set(s.rota.map(r=>r.rep+'|'+r.date)).size!==s.rota.length ||
      !Array.isArray(s.blocks) || !s.blocks.every(b=>row(b)&&string(b.id)&&b.id&&rep(b.rep)&&validDate(b.date)&&
      validSpan(b.start,b.end)&&string(b.reason)&&b.reason.length<=100) ||
      new Set(s.blocks.map(b=>b.id)).size!==s.blocks.length) throw Error('The export contains an invalid rota or time block.');
    if(s.adSpend===undefined) s.adSpend=[];
    if(!Array.isArray(s.adSpend)||!s.adSpend.every(e=>row(e)&&validDate(e.date)&&paidSources.includes(e.channel)&&
      string(e.campaign)&&e.campaign.length<=100&&Number.isFinite(e.value)&&e.value>=0&&e.value<=Number.MAX_SAFE_INTEGER/100)||
      new Set(s.adSpend.map(spendKey)).size!==s.adSpend.length) throw Error('The export contains invalid ad spend.');
    const booker = id => id==='' || s.bookers.some(p=>p.id===id);
    const appointment = b => row(b) && validDate(b.date) && validTime(b.time) && rep(b.rep) && booker(b.booker) && stamp(b.created) && ['Scheduled','Cancelled','No-show'].includes(b.state);
    const sale = d => row(d) && (d.date==='' || validDate(d.date)) && (d.rep==='' || rep(d.rep)) && Number.isFinite(d.value) && d.value>0;
    const callback = c => row(c) && validDate(c.date) && (c.time==='' || validTime(c.time));
    const quote = q => row(q) && string(q.draft) && ['Draft','Approved','Simulated'].includes(q.state);
    const identity = new Set(), ids = new Set();
    for (const x of s.items) {
      const a=x?.source, w=x?.work;
      if (!row(x) || !string(x.id) || !x.id || ids.has(x.id) || !origins.includes(x.origin) || !row(a) ||
        !string(a.identity) || !a.identity || identity.has(a.identity) || !string(a.postcode) || (x.origin!=='Tracker' && !validPostcode(a.postcode)) || !validDate(a.received) ||
        !Object.values(a).every(string) || (a.receivedAt && (!stamp(a.receivedAt) || london(a.receivedAt).date!==a.received)) || (x.origin==='Tracker' && (!sources.includes(a.channel) || !['Other','Scotland'].includes(a.region))) ||
        !row(w) || !statuses.includes(w.status) || !string(w.notes) || !Array.isArray(w.calls) ||
        !w.calls.every(c=>row(c) && stamp(c.at) && ['No answer','Spoke to them','Need to call back','Wants quote'].includes(c.outcome) && (!c.callback || callback(c.callback))) ||
        !Array.isArray(w.history) || !w.history.every(e=>row(e) && string(e.event) && stamp(e.at) &&
        (!e.appointment || appointment(e.appointment)) && (!e.sale || sale(e.sale)) && (e.event!=='Booked' || appointment(e.appointment))) ||
        (w.appointment!==null && !appointment(w.appointment)) || (w.sale!==null && !sale(w.sale)) ||
        (w.inHouse!==undefined && typeof w.inHouse!=='boolean') ||
        (w.installed!==undefined && (!string(w.installed)||!validInstalled(w.installed))) ||
        (w.service!==undefined && (!string(w.service)||w.service.length>100)) ||
        (w.marketing!==undefined && (!row(w.marketing)||![...marketingSources,''].includes(w.marketing.channel)||
          !string(w.marketing.campaign)||w.marketing.campaign.length>100)) ||
        (w.callback!==null && !callback(w.callback)) || (w.quote && !quote(w.quote)) ||
        (w.status==='Trash' && !statuses.slice(0,-1).includes(w.previous)) ||
        (w.imported!==undefined && (!row(w.imported) || typeof w.imported.booked!=='boolean' || !(w.imported.visitDay==='' || validDate(w.imported.visitDay)))) ||
        (!w.imported && ((w.status==='Deal' || w.previous==='Deal') && !w.sale)) ||
        (!w.imported && ((w.status==='Booked' || w.previous==='Booked') && w.appointment?.state!=='Scheduled'))) throw Error('One of the lead records is not valid.');
      ids.add(x.id);
      identity.add(a.identity);
    }
    if (!s.alerts.every(a=>row(a) && ids.has(a.id) && stamp(a.at) && typeof a.read==='boolean')) throw Error('The export contains an invalid alert.');
    return s;
  }
  return {setActor,duplicateIds,regionOf,sources,origins,statuses,key,london,add,periods,id,normal,phone,minutes,asTime,validDate,validTime,validPostcode,active,duplicates,due,bump,call,conflicts,inHouse,setInHouse,book,endBooking,sell,trash,restore,create,report,incoming,seed,validate,submissionTime,sortLeads,findPostcode,installed,installedFromLead,installAnswer,setInstalled,filterLeads,modes,rotaFor,saveRota,saveBlock,availability,marketingSources,paidSources,services,marketing,spendKey,saveSpend,adsReport};
})();
if (typeof module !== 'undefined') module.exports = Model;
