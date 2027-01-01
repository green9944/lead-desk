'use strict';
const M = Model;
const $ = selector => document.querySelector(selector);
const view = $('#view'), dialog = $('#dialog');
const esc = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const gbp = new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP',minimumFractionDigits:0,maximumFractionDigits:2});
const money = v => gbp.format(v);
const dates = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'numeric',month:'short'});
const longDates = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',year:'numeric'});
const longDate = d => longDates.format(new Date(d+'T12:00:00Z'));
const fullDates = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short',year:'numeric'});
const fmt = (d, full = false) => !d ? 'no date' : (full?fullDates:dates).format(new Date(d+'T12:00:00Z'));
const when = at => {const l=M.london(at);return fmt(l.date,true)+' · '+l.time;};
const range = (a,b) => a===b ? fmt(a,true) : fmt(a)+' – '+fmt(b,true);
const today = () => M.london().date;
let sb, store, me, state;
let page = location.hash === '#calendar' ? 'Calendar' : 'Dashboard';
let search = '', postcodeSearch = '', leadOrder = 'newest', dateFrom = '', dateTo = '', installYear = '', salesOrigin = '', agendaDate = today(), toastTimer;
const adsMonth=M.periods(today())[2];
let adsFrom=adsMonth.start, adsTo=today(), adsQuery='';
let calendarMode='day', fullDay=false, monthCursor='';
const calendarWindow = '<a class="window-link" href="/#calendar" target="_blank" rel="noopener">Open calendar on second screen</a>';
const dashboardWindow = '<a class="window-link" href="/#dashboard" target="_blank" rel="noopener">Open dashboard separately</a>';
const lookup = id => state.items.find(x=>x.id===id);
const named = (list,id) => state[list].find(p=>p.id===id)?.name || 'Unassigned';
const customer = x => x.source.name || x.source.postcode || x.source.phone || 'No name given';
const visitDay = x => x.work.appointment?.date || x.work.imported?.visitDay || '';
const myBooker = () => state.bookers.find(p=>p.active&&p.name.toLowerCase()===me.name.toLowerCase())?.id || '';
const button = (action,label,id='',style='') => `<button type="button" class="${style}" data-action="${action}" data-id="${esc(id)}">${label}</button>`;
const empty = label => `<p class="panel empty">${label}</p>`;
const option = (value,label,selected) => `<option value="${esc(value)}"${value===selected?' selected':''}>${esc(label)}</option>`;
const options = (list, selected='', blank='Choose…') => option('',blank,selected)+list.map(p=>option(p.id,p.name+(p.active?'':' (inactive)'),selected)).join('');
const eligible = (list, keep=[]) => state[list].filter(p=>p.active || keep.includes(p.id));
const nameField = (label,name,value='',attrs='') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const selectField = (label,name,opts,attrs='') => `<label>${label}<select name="${name}" ${attrs}>${opts}</select></label>`;
const textarea = (label,name,value='',attrs='') => `<label>${label}<textarea name="${name}" rows="3" ${attrs}>${esc(value)}</textarea></label>`;
const submit = label => `<button type="submit" class="primary">${label}</button>`;
const formEnd = (label,back) => `<p class="statusline" role="alert"></p><div class="modal-actions">${back||''}${submit(label)}</div>`;
function notify(message) {
  $('#toast').textContent=message;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('#toast').textContent='',3600);
}
// Every edit runs against the newest shared copy. If somebody else saved first, fetch their changes and run it again.
let saving=Promise.resolve();
function change(fn, message, {refresh=true}={}) {
  const run=saving.then(()=>commit(fn));
  saving=run.catch(()=>{});
  return run.then(()=>{
    if(refresh) {const scroll=$('.sheet-scroll')?.scrollTop;render();if(scroll&&$('.sheet-scroll'))$('.sheet-scroll').scrollTop=scroll;}
    else renderNav();
    if(message) notify(message);
  });
}
async function commit(fn) {
  for(let tries=0;tries<6;tries++) {
    const next=JSON.parse(JSON.stringify(store.state()));
    fn(next);
    M.validate(next);
    let saved;
    try {saved=await store.save(next);}
    catch(err) {
      console.error(err);
      if(/bad_changes/.test(err.message)) throw Error('That is too much to save in one go.');
      if(err.code==='42501') throw Error('This login no longer has access.');
      throw Error('Couldn’t confirm the save. Check your connection, then check the record before trying again.');
    }
    if(!saved) await store.pull();
    state=store.state();
    if(saved) return;
  }
  throw Error('Several people are saving at once. Please try again.');
}
// Bring in other people's changes without disturbing what is being typed.
let pulling=null;
function sync() {
  return pulling ||= saving.then(async()=>{
    const before=new Set(state.items.map(x=>x.id));
    if(!await store.pull()) return;
    state=store.state();
    const added=state.items.filter(x=>!before.has(x.id)&&x.origin==='Tracker'&&x.work.status!=='Trash');
    refreshView();
    if(added.length&&!muted()) notify(added.length===1?`New lead: ${customer(added[0])} · ${added[0].source.channel}`:`${added.length} new leads`);
  }).catch(err=>{console.error(err);if(err.noAccess)location.reload();}).finally(()=>{pulling=null;});
}
function refreshView() {
  const list=$('#list'), focus=document.activeElement;
  if(floating) {renderNav();floating.stale=true;}
  else if(focus?.matches('#ads-query')) {renderNav();$('#ads-marketing-rows').innerHTML=marketingRows();}
  else if(list&&focus?.matches('#search,#postcode-search,[name=leadOrder],.date-field')) {renderNav();list.innerHTML=listRows();}
  else if(!dialog.open&&focus?.matches('#view input,#view select,#view textarea')) renderNav();
  else {const scroll=$('.sheet-scroll')?.scrollTop;render();if(scroll&&$('.sheet-scroll'))$('.sheet-scroll').scrollTop=scroll;}
}
const muted = () => localStorage.getItem('lead-desk-mute')==='yes';
const seenAt = () => localStorage.getItem('lead-desk-seen')||'';
const arrived = x => x.work.history[0]?.at||x.source.receivedAt||'';
const unseen = () => state.items.filter(x=>x.origin==='Tracker'&&!x.work.inHouse&&x.work.status==='New'&&arrived(x)>seenAt()&&x.work.history[0]?.by!==me.name);
function modal(title,html,wide=false) {
  hideLeadPreview();
  dialog.classList.toggle('wide',wide);
  dialog.innerHTML=`<div class="modal-head"><h2 id="dialog-title">${esc(title)}</h2><button class="close" aria-label="Close" data-action="close">×</button></div><div class="modal-body">${html}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}
function header(title,description='',actions='') {
  return `<div class="heading"><div><h1>${title}</h1>${description?`<p class="sub">${description}</p>`:''}</div>${actions}</div>`;
}
function queue(name) {
  if(name==='Find lead') return M.active(state);
  if(name==='In house') return state.items.filter(M.inHouse);
  return state.items.filter(x=>{
    const status=x.work.status;
    if(M.inHouse(x)) return false;
    if (name==='New' || name==='Scotland') return x.origin==='Tracker' && ['New','Called'].includes(status) && (x.source.region==='Scotland')===(name==='Scotland');
    if (name==='Called') return x.origin==='Tracker' && status==='Called';
    return status===name;
  });
}
function matches(x,q) {
  const a=x.source;
  return !q || M.normal(a.postcode).includes(M.normal(q)) || customer(x).toLowerCase().includes(q.toLowerCase()) ||
    (M.phone(q) && M.phone(a.phone).includes(M.phone(q))) || String(a.email||'').toLowerCase().includes(q.toLowerCase());
}
function pill(text,style='') {return `<span class="pill ${style}">${esc(text)}</span>`;}
const sourcePill = x => x.origin==='Tracker' ? pill(x.source.channel,'src'+M.sources.indexOf(x.source.channel)) : pill(x.origin,'src5');
const inbound = x => x.source.channel==='All Enquiries' && /money\s*penny/i.test(x.source.subject||'');
const housePill = x => x.work.inHouse ? pill('In house','house') : '';
const houseButton = (x,label='In house') => button('house-on',label,x.id);
const seller = (x,id) => !id&&x.work.inHouse ? 'In house' : named('reps',id);
const dayOnly = x => !x.work.appointment&&x.work.imported?.visitDay ? 'Visit '+fmt(x.work.imported.visitDay,true)+' · time and rep not set' : '';
function callSummary(x) {
  const calls=[...x.work.calls].sort((a,b)=>b.at.localeCompare(a.at));
  const day=today();
  const attempts=calls.filter(c=>M.london(c.at).date===day).length;
  return !calls.length ? 'No calls yet' : attempts ? `${attempts} attempt${attempts===1?'':'s'} today · last ${M.london(calls[0].at).time}` : 'Last '+when(calls[0].at);
}
function appointmentLabel(x) {
  const b=x.work.appointment;
  return b ? esc(b.time)+' · '+esc(named('reps',b.rep)) : '';
}
function renderNav() {
  const tab = (name,count='') => `<button data-action="page" data-id="${esc(name)}"${page===name?' aria-current="page"':''}>${name}${count!==''?`<span class="count">${count}</span>`:''}</button>`;
  $('#nav').innerHTML=tab('Dashboard')+tab('Calendar')+tab('Reports')+tab('Ads data')+'<p class="group">Lead queues</p>'+
    ['New','Scotland','In house','Find lead','Called','Follow-up','Booked','Quotes','No answer','Dead','Deal','Trash'].map(n=>tab(n,n==='Find lead'?'':queue(n).length)).join('')+
    '<p class="group">Workspace</p>'+tab('Settings');
  $('#today').textContent=fmt(today(),true)+' · UK time';
  const alerts=$('#alerts');
  alerts.textContent=muted() ? 'Alerts muted' : 'New leads ('+unseen().length+')';
}
function agendaRows(day) {
  return M.active(state).filter(x=>x.work.appointment?.state==='Scheduled' && x.work.appointment.date===day)
    .sort((a,b)=>a.work.appointment.time.localeCompare(b.work.appointment.time));
}
function reportCard(p) {
  const r=M.report(state,p,salesOrigin);
  const metric=(n,l)=>`<div class="metric"><b>${n}</b><span>${l}</span></div>`;
  const split=(a,b)=>`<div class="split"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  const bar=(label,value,pct)=>`<div class="bar-row"><span>${esc(label)}</span><strong>${esc(value)}</strong><div class="track" aria-hidden="true"><div class="fill" style="width:${pct}%"></div></div></div>`;
  const max=Math.max(1,...r.reps.map(x=>x.value));
  return `<article class="panel period"><div><h2>${p.name}</h2><p class="small muted">${range(p.start,p.end)}</p></div>
    <div class="metrics">${metric(r.leads,'Leads received')}${metric(r.bookings,'Bookings created')}${metric(r.deals,'Deals won')}${metric(money(r.value),'Sales value')}</div>
    <section><h3>Bookings by booker</h3><p class="small muted">${range(p.from,p.to)}${p.cycle?' · Appointment cycle '+range(p.cycle,M.add(p.cycle,6)):''}</p>
    ${r.bookers.map(b=>split(named('bookers',b.id),b.n)).join('')||'<p class="small muted">No bookings created</p>'}</section>
    <section><h3>Sales by origin</h3>${r.origins.filter(o=>!salesOrigin||o.name===salesOrigin).map(o=>split(o.name,`${o.n} · ${money(o.value)}`)).join('')}</section>
    <section><h3>Sales by rep</h3>${r.reps.map(x=>bar(x.name,`${money(x.value)} · ${x.n}`,100*x.value/max)).join('')}</section>
    <section class="conversion"><h3>Lead-to-deal conversion</h3><p class="small muted">Tracker leads received in period, won by period end.</p>
    ${r.sources.map(x=>bar(x.name,x.rate===null?'— · 0/0':`${Math.round(x.rate*100)}% · ${x.n}/${x.total}`,100*(x.rate||0))).join('')}</section>
    </article>`;
}
function dashboard() {
  const date=today(), tomorrow=M.add(date,1);
  const periods=M.periods(date);
  const revenue=periods.map(period=>M.report(state,period));
  const ranking=[...revenue[1].reps].sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name));
  const largest=Math.max(1,...ranking.map(r=>r.value));
  const appointments=(title,day)=>{
    const rows=agendaRows(day), loose=M.active(state).filter(x=>x.work.status==='Booked'&&dayOnly(x)&&visitDay(x)===day);
    return `<section class="appointment-day"><div class="row between"><h3>${title}</h3><span class="small muted">${fmt(day,true)}</span></div>
      ${rows.length?`<table class="brief-agenda"><thead><tr><th scope="col">Rep</th><th scope="col">Postcode</th><th scope="col">Time</th></tr></thead><tbody>
      ${rows.map(x=>`<tr><td>${esc(named('reps',x.work.appointment.rep))}</td><td>${button('detail',esc(x.source.postcode),x.id,'link')}</td><td>${esc(x.work.appointment.time)}</td></tr>`).join('')}</tbody></table>`:loose.length?'':'<p class="small muted calendar-empty">No appointments scheduled.</p>'}
      ${loose.length?`<p class="small calendar-empty"><strong>Time and rep not set:</strong> ${loose.map(x=>button('detail',esc(x.source.postcode||customer(x)),x.id,'link')).join(', ')}</p>`:''}</section>`;
  };
  return header('Dashboard','',calendarWindow)+
    `<section class="revenue" aria-labelledby="revenue-title"><h2 id="revenue-title">Sales revenue</h2><div class="revenue-grid">
    ${periods.map((p,i)=>`<div class="revenue-total"><span>${p.name}</span><strong>${money(revenue[i].value)}</strong></div>`).join('')}</div></section>
    <div class="dashboard-grid">
      <section class="panel dashboard-panel"><div class="row between"><h2>Rep appointments</h2>${button('day','View calendar',date)}</div>
      ${appointments('Today',date)}${appointments('Tomorrow',tomorrow)}</section>
      <section class="panel dashboard-panel"><div><h2>Weekly sales by rep</h2><p class="small muted">${range(periods[1].start,periods[1].end)} · All sales origins</p></div>
      <ul class="weekly-chart" aria-label="Rep sales totals in pounds">${ranking.map(r=>`<li><span>${esc(r.name)}</span><div class="weekly-track" aria-hidden="true"><div class="weekly-fill" style="width:${100*r.value/largest}%"></div></div><strong>${money(r.value)}</strong></li>`).join('')}</ul></section>
    </div>`;
}
function reports() {
  return header('Reports','Lead intake, bookings, sales and conversion',selectField('Sales origin','salesOrigin',
    option('','All origins',salesOrigin)+M.origins.map(o=>option(o,o,salesOrigin)).join('')))+
    `<div class="periods">${M.periods(today()).map(reportCard).join('')}</div>`;
}
function calendarEvents(date) {
  const appointments=M.active(state).filter(x=>x.work.appointment?.state==='Scheduled');
  const yesterday=M.add(date,-1);
  return appointments.flatMap(x=>{
    const b=x.work.appointment;
    if(b.date!==date&&b.date!==yesterday) return [];
    const start=M.minutes(b.time)-(b.date===yesterday?1440:0);
    const parts=[{start,end:start+60,type:'appointment'},{start:start+60,end:start+120,type:'travel'}];
    return parts.filter(p=>p.end>0&&p.start<1440).map(p=>({...p,start:Math.max(0,p.start),end:Math.min(1440,p.end),x,rep:b.rep}));
  });
}
const clock = n => n===1440?'24:00':M.asTime(n);
function planLabel(plan) {
  if(!plan) return 'No rota set';
  return plan.mode==='Off'?'Off':plan.start+'–'+plan.end;
}
function timetable(date,editing='',booking=null) {
  const preview=Boolean(booking);
  const expanded=preview?booking.fullDay:fullDay;
  const events=calendarEvents(date);
  const blocks=(state.blocks||[]).filter(b=>b.date===date);
  const original=preview?lookup(editing)?.work.appointment?.rep:'';
  const reps=eligible('reps',[...events,...blocks].map(x=>x.rep).concat(original||[]));
  if(!reps.length) return empty('No active reps. Add one in Settings.');
  const plans=reps.map(r=>M.rotaFor(state,r.id,date)).filter(r=>r?.mode==='Working');
  const dayParts=[...events,...blocks.filter(b=>!(b.start==='00:00'&&b.end==='24:00')).map(b=>({start:M.minutes(b.start),end:M.minutes(b.end)})),
    ...plans.map(p=>({start:M.minutes(p.start),end:M.minutes(p.end)}))];
  if(preview&&M.validTime(booking.time)) {
    const start=M.minutes(booking.time);
    dayParts.push({start,end:Math.min(start+120,1440)});
  }
  const start=expanded?0:Math.floor(Math.min(420,...dayParts.map(p=>p.start))/60)*60;
  const end=expanded?1440:Math.ceil(Math.max(1200,...dayParts.map(p=>p.end))/60)*60;
  const hours=(end-start)/60;
  const position=(a,b)=>`top:${100*(Math.max(start,a)-start)/(end-start)}%;height:${100*(Math.min(end,b)-Math.max(start,a))/(end-start)}%`;
  const span=(a,b)=>clock(a)+'–'+clock(b);
  const marks=Array.from({length:hours},(_,i)=>`<span>${clock(start+i*60)}</span>`).join('');
  return `<div class="timeline-scroll ${preview?'booking-timeline':''}" tabindex="0" aria-label="Appointment timetable"><div class="timeline" style="--reps:${reps.length};--hours:${hours}">
    <div class="timeline-axis"><div class="timeline-header">UK time</div><div class="timeline-hours">${marks}</div></div>
    ${reps.map(r=>{
      const plan=M.rotaFor(state,r.id,date);
      const shades=plan?.mode==='Off'?[[start,end]]:plan?.mode==='Working'?[[start,M.minutes(plan.start)],[M.minutes(plan.end),end]]:[];
      const rowBlocks=blocks.filter(b=>b.rep===r.id);
      const rowEvents=events.filter(e=>e.rep===r.id).sort((a,b)=>a.start-b.start||a.end-b.end);
      const canSelect=preview&&(r.active||r.id===original);
      const slots=canSelect?Array.from({length:hours*2},(_,i)=>start+i*30).filter(n=>
        !rowEvents.some(e=>e.type==='appointment'&&e.x.id!==editing&&e.start<=n&&n<e.end)):[];

      const ends=[];
      for(const event of rowEvents) {
        const free=ends.findIndex(n=>n<=event.start);
        event.lane=free<0?ends.length:free;
        ends[event.lane]=event.end;
      }
      return `<section class="timeline-rep"><div class="timeline-header"><strong>${esc(r.name)}</strong><span>${esc(planLabel(plan))}</span>
        ${!preview&&r.active?button('block-new','Block time',r.id,'grid-action'):''}</div>
        <div class="timeline-track">${shades.filter(([a,b])=>b>a).map(([a,b])=>`<span aria-hidden="true" class="off-hours" style="${position(a,b)}"></span>`).join('')}
        ${rowBlocks.map(b=>`<span aria-hidden="true" class="block-hours" style="${position(M.minutes(b.start),M.minutes(b.end))}"></span>`).join('')}
        ${slots.map(n=>{
          const travel=rowEvents.some(e=>e.type==='travel'&&e.x.id!==editing&&e.start<=n&&n<e.end);
          const label='Select '+r.name+' at '+clock(n)+(travel?' during travel time':'');
          return `<button type="button" class="booking-slot ${travel?'booking-slot-travel':''}" data-action="booking-slot" data-id="${esc(r.id)}" data-time="${clock(n)}"
            aria-label="${esc(label)}" aria-pressed="false" style="${position(n,n+30)}">${clock(n)}${travel?' · Travel':''}</button>`;
        }).join('')}
        ${rowEvents.map(e=>{
          const where=position(e.start,e.end)+`;--lane:${e.lane};--lanes:${ends.length}`;
          const x=e.x;
          if(e.type==='travel') return `<span class="timeline-travel ${canSelect?'travel-under-slots':''}" style="${where}" ${canSelect?'aria-hidden="true"':''}>${canSelect?'':span(e.start,e.end)+' · Travel'}</span>`;
          const label=`${clock(e.start)} · ${x.source.postcode}`;
          const clash=M.availability(state,x.work.appointment).length;
          const tag=preview?'div':'button';
          return `<${tag} class="timeline-lead ${clash?'rota-clash':''}" style="${where}" ${preview?'tabindex="0"':'type="button" data-action="detail"'} data-id="${esc(x.id)}" data-preview aria-label="${esc(label+' · '+customer(x)+(clash?' · Availability clash':''))}">
          <strong>${esc(label)}</strong><span>${esc(customer(x))}${x.id===editing?' · Current':''}</span><span>${clash?'Availability clash':esc(x.origin)}</span></${tag}>`;
        }).join('')}
        ${preview?`<div class="booking-drop" data-rep="${esc(r.id)}" data-start="${start}" data-end="${end}" hidden><strong></strong><span></span></div>
          <div class="booking-drop booking-drop-travel" hidden>Travel</div>`:''}</div></section>`;
    }).join('')}</div></div>`;
}
function weekRota(monday) {
  const days=Array.from({length:7},(_,i)=>M.add(monday,i));
  const reps=eligible('reps');
  const events=days.map(agendaRows);
  return `<div class="table-scroll" tabindex="0" aria-label="Weekly rep rota"><table class="rota-table"><thead><tr><th scope="col">Rep</th>
  ${days.map(d=>`<th scope="col">${button('day',esc(fmt(d,true).split(' ').slice(0,-1).join(' ')),d,'link')}</th>`).join('')}</tr></thead><tbody>
  ${reps.map(r=>`<tr><th scope="row">${esc(r.name)}<br>${button('rota-edit','Edit week',r.id,'link')}</th>
    ${days.map((d,i)=>{
      const plan=M.rotaFor(state,r.id,d);
      const blocks=(state.blocks||[]).filter(b=>b.rep===r.id&&b.date===d);
      const bookings=events[i].filter(x=>x.work.appointment.rep===r.id);
      return `<td><span class="rota-plan ${plan?.mode==='Off'?'off':''}">${esc(planLabel(plan))}</span>
      ${bookings.map(x=>`<button type="button" class="week-lead ${M.availability(state,x.work.appointment).length?'rota-clash':''}" data-action="detail" data-id="${esc(x.id)}" data-preview>${esc(x.work.appointment.time+' · '+x.source.postcode)}</button>`).join('')}
      ${blocks.map(b=>button('block-edit',esc(b.start+'–'+b.end+' '+b.reason),b.id,'week-block')).join('')}
      <button type="button" class="grid-action" data-action="block-new" data-id="${esc(r.id)}" data-date="${d}" aria-label="Block time for ${esc(r.name)} on ${fmt(d,true)}">Block time</button></td>`;
    }).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function monthPicker() {
  const first=monthCursor||agendaDate.slice(0,7)+'-01';
  const last=M.periods(first)[2].end;
  const offset=(new Date(first+'T12:00:00Z').getUTCDay()+6)%7;
  const fmtMonth=new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'Europe/London'});
  return `<details class="month-picker" ${monthCursor?'open':''}><summary>Pick a date</summary><div class="panel month-popover">
    <div class="row between">${button('calendar-month','Previous',M.add(first,-1).slice(0,7)+'-01')}
    <strong>${fmtMonth.format(new Date(first+'T12:00:00Z'))}</strong>
    ${button('calendar-month','Next',M.add(last,1))}</div>
    <div class="month-grid">
    ${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>`<span class="small muted">${d}</span>`).join('')}
    ${'<span></span>'.repeat(offset)}
    ${Array.from({length:Number(last.slice(-2))},(_,i)=>{
      const day=M.add(first,i);
      return `<button data-action="calendar-date" data-id="${day}" aria-label="${fmt(day,true)}" aria-pressed="${day===agendaDate}" ${day===today()?'aria-current="date"':''}>${i+1}</button>`;
    }).join('')}</div></div></details>`;
}
function calendar() {
  const monday=M.periods(agendaDate)[1].start;
  const weekly=calendarMode==='week';
  const step=weekly?7:1;
  const heading=weekly?range(monday,M.add(monday,6)):longDate(agendaDate);
  const blocks=(state.blocks||[]).filter(b=>b.date===agendaDate).sort((a,b)=>a.start.localeCompare(b.start));
  return header('Calendar','',`<div class="row">${dashboardWindow}${button('block-new','Block rep time')}${button('external','Add external appointment','','primary')}</div>`)+
    `<section class="panel stack"><div class="row between"><div class="calendar-tabs" aria-label="Calendar view">
    <button data-action="calendar-mode" data-id="day" aria-pressed="${!weekly}">Day schedule</button>
    <button data-action="calendar-mode" data-id="week" aria-pressed="${weekly}">Weekly rota</button></div>
    <div class="row calendar-nav">${button('calendar-date',weekly?'Previous week':'Previous day',M.add(agendaDate,-step))}
    ${button('calendar-date','Today',today())}${button('calendar-date',weekly?'Next week':'Next day',M.add(agendaDate,step))}
    ${monthPicker()}</div></div>
    <div class="row between ${weekly?'':'schedule-day'}"><h2>${heading}</h2>${weekly?'':button('calendar-hours',fullDay?'Show working day':'Show 24 hours')}</div>
    ${weekly?weekRota(monday):`<div class="row small muted calendar-key"><span>Appointment</span><span>Travel</span><span>Blocked</span><span>Outside rota</span></div>
    ${timetable(agendaDate)}
    ${blocks.length?`<div class="row"><strong>Time blocks</strong>${blocks.map(b=>button('block-edit',esc(named('reps',b.rep)+' · '+b.start+'–'+b.end+(b.reason?' · '+b.reason:'')),b.id,'week-block')).join('')}</div>`:''}`}</section>`;
}
function rotaForm(rep,monday,source=monday) {
  modal('Weekly rota · '+named('reps',rep),`<form class="stack" data-form="rota" data-rep="${esc(rep)}" data-monday="${monday}">
  <div class="row between"><p>${range(monday,M.add(monday,6))}</p>${button('rota-copy','Copy previous week',rep)}</div>
  <p class="small muted">Set working hours or mark a day off. A day with no rota set stays bookable.</p>
  ${Array.from({length:7},(_,i)=>{
    const day=M.add(monday,i), plan=M.rotaFor(state,rep,M.add(source,i)), mode=plan?.mode||'Unplanned';
    return `<fieldset class="rota-edit-day"><legend>${fmt(day,true)}</legend>
    ${selectField('Availability','mode'+i,M.modes.map(m=>option(m,m==='Unplanned'?'No rota set':m,mode)).join(''),'data-rota-mode')}
    <div class="rota-time-fields" ${mode==='Working'?'':'hidden'}>${nameField('From','start'+i,plan?.start||'09:00','type="time"')}${nameField('Until','end'+i,plan?.end||'17:00','inputmode="numeric" placeholder="17:00" maxlength="5"')}</div></fieldset>`;
  }).join('')}${formEnd('Save weekly rota',button('close','Cancel'))}</form>`);
}
function blockForm(rep,date,block) {
  const allDay=block?.start==='00:00'&&block?.end==='24:00';
  modal(block?'Edit time block':'Block rep time',`<form class="stack" data-form="block" data-block="${esc(block?.id)}">
  <div class="grid">${selectField('Rep','rep',options(eligible('reps',[rep]),rep),'required')}
  ${nameField('Date','date',date,'type="date" required')}</div>
  <label class="check"><input name="allDay" type="checkbox" ${allDay?'checked':''}> All day</label>
  <div class="grid" id="block-times" ${allDay?'hidden':''}>${nameField('From','start',allDay?'09:00':block?.start||'12:00','type="time"')}
  ${nameField('Until','end',allDay?'17:00':block?.end||'13:00','type="time"')}</div>
  ${nameField('Reason (optional)','reason',block?.reason,'maxlength="100" placeholder="For example, training"')}
  <p class="small muted">Existing appointments stay in the calendar. Any affected booking is marked with an availability clash.</p>
  ${formEnd(block?'Save time block':'Block time',block?button('block-remove','Remove block',block.id):button('close','Cancel'))}</form>`);
}
function submitted(x, full=false) {
  if(x.origin!=='Tracker') return '—';
  const time=M.submissionTime(x);
  const date=full?fmt(x.source.received,true):x.source.received.split('-').reverse().join('/');
  return `<time datetime="${esc(x.source.receivedAt||x.source.received)}" ${time?'':'title="Submission time unavailable"'}>${date}${time?' · '+time:' · —'}</time>`;
}
const hasEnquiry = x => Boolean(x.source.issue||x.source.subject||x.source.details);
const enquiryCell = x => hasEnquiry(x)?`<button type="button" class="cell-button" data-action="enquiry" data-id="${esc(x.id)}" aria-haspopup="dialog" title="Read the full enquiry">${esc(x.source.issue||x.source.subject||'View form')}</button>`:'—';
function installedCell(x) {
  const label=esc(M.installed(x)?.label||'');
  return x.work.status==='Trash'?label:`<button type="button" class="cell-button installed-cell" data-action="installed-edit" data-id="${esc(x.id)}" data-from="table" aria-label="${label?'Installed '+label+', edit':'Add installation year'}" title="${label?'Edit':'Add'} installation year">${label}</button>`;
}
const original = a => a.details ? `<details><summary>Everything on the original form</summary><p class="wrap small">${esc(a.details)}</p></details>` : '';
function enquiry(x) {
  const a=x.source;
  modal('Enquiry · '+customer(x),`<div class="stack" data-dismiss><div class="row">${sourcePill(x)}<span class="small muted">${submitted(x,true)}</span></div>
    ${a.subject?`<h3>${esc(a.subject)}</h3>`:''}${a.issue?`<p class="wrap">${esc(a.issue)}</p>`:''}${original(a)}
    <div class="modal-actions">${button('detail','Open lead',x.id)}${button('close','Close')}</div></div>`);
}
function installedForm(x,from) {
  const now=M.installed(x), typed=x.work.installed, said=M.installedFromLead(x), answer=M.installAnswer(x);
  modal('Installation year · '+customer(x),`<form class="stack" data-form="installed" data-id="${esc(x.id)}" data-from="${esc(from)}">
    ${answer||said?`<p class="hint">The customer’s answer: ${esc(answer||said.label)}</p>`:''}
    ${nameField('Year installed','year',now&&now.lo===now.hi?now.lo:'','inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="YYYY" autocomplete="off" title="Four digits, for example 2014"')}
    <p class="small muted">Saving replaces what the list shows. Leave it blank to show nothing.</p>
    <p class="statusline" role="alert"></p><div class="modal-actions">${from==='table'?button('close','Cancel'):back(x.id)}
    ${typed!==undefined&&said?'<button name="intent" value="Original">Use the customer’s answer</button>':''}${submit('Save year')}</div></form>`);
  dialog.querySelector('[name=year]').focus();
}
const dmy = d => d.split('-').reverse().join('/');
const calendarIcon = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1.75" y="2.75" width="12.5" height="11.5" rx="2"/><path d="M1.75 6.5h12.5M5 1v3M11 1v3"/></svg>';
const dateText = d => `<span${d?'':' class="unset"'}>${d?dmy(d):'DD/MM/YYYY'}</span>${calendarIcon}`;
const dateField = (label,id,d) => `<label class="date-label">${label}<button type="button" class="date-field" data-action="float" data-id="${id}" aria-haspopup="dialog" aria-label="${label}, ${d?dmy(d):'not set'}">${dateText(d)}</button></label>`;
// One small pop-up, drawn over the page so nothing underneath moves: a calendar for either date, or the Installed menu.
let floating=null;
const floatAnchor = () => floating.anchor?.isConnected?floating.anchor:view.querySelector(`[data-action=float][data-id="${floating.kind}"]`);
function openFloat(kind,anchor) {
  if(floating?.kind===kind) return closeFloat(true);
  closeFloat();
  const el=document.createElement('div');
  el.id='floating';el.className='panel floating';
  el.setAttribute('role','dialog');
  el.setAttribute('aria-label',kind==='start'?'Choose start date':kind==='end'?'Choose end date':'Sort and filter by installation year');
  document.body.append(el);
  floating={kind,el,anchor,month:(kind==='start'?dateFrom||dateTo:dateTo||dateFrom).slice(0,7)||today().slice(0,7)};
  drawFloat();
  (el.querySelector('[aria-pressed=true]')||el.querySelector('[aria-current=date]:not(:disabled)')||el.querySelector('button,select')).focus({preventScroll:true});
}
function closeFloat(refocus=false) {
  if(!floating) return;
  const {el,stale}=floating, anchor=refocus&&floatAnchor();
  floating=null;el.remove();
  if(anchor) anchor.focus({preventScroll:true});
  if(stale) refreshView();
}
function drawFloat() {
  const {kind,el}=floating;
  el.innerHTML=kind==='installed'?installedMenu():datePicker(kind,floating.month);
  const a=floatAnchor().getBoundingClientRect(), b=el.getBoundingClientRect(), gap=6;
  el.style.left=Math.max(gap,Math.min(a.left,document.documentElement.clientWidth-b.width-gap))+'px';
  el.style.top=(a.bottom+gap+b.height<=innerHeight||a.top<b.height+gap?Math.max(gap,Math.min(a.bottom+gap,innerHeight-b.height-gap)):a.top-b.height-gap)+'px';
}
function datePicker(kind,month) {
  const first=month+'-01', days=Number(M.periods(first)[2].end.slice(-2)), offset=(new Date(first+'T12:00:00Z').getUTCDay()+6)%7;
  const chosen=kind==='start'?dateFrom:dateTo, year=Number(month.slice(0,4));
  const thisYear=Number(today().slice(0,4)), from=Math.min(year,thisYear,...state.items.map(x=>Number(x.source.received.slice(0,4))));
  const blocked=d=>kind==='start'?dateTo&&d>dateTo:dateFrom&&d<dateFrom;
  const names=Array.from({length:12},(_,i)=>new Intl.DateTimeFormat('en-GB',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2026,i,1))));
  const step=(label,to,sign)=>`<button type="button" data-action="float-month" data-id="${to}" aria-label="${label}" ${Number(to.slice(0,4))<from||Number(to.slice(0,4))>Math.max(year,thisYear)?'disabled':''}>${sign}</button>`;
  return `<div class="float-head">${step('Previous month',M.add(first,-1).slice(0,7),'‹')}
    <select name="floatMonth" aria-label="Month">${names.map((n,i)=>option(String(i+1).padStart(2,'0'),n,month.slice(5))).join('')}</select>
    <select name="floatYear" aria-label="Year">${Array.from({length:Math.max(year,thisYear)-from+1},(_,i)=>option(String(from+i),String(from+i),String(year))).join('')}</select>
    ${step('Next month',M.add(first,days).slice(0,7),'›')}</div>
    <div class="month-grid">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(d=>`<span class="small muted">${d}</span>`).join('')}${'<span></span>'.repeat(offset)}
    ${Array.from({length:days},(_,i)=>{
      const d=M.add(first,i);
      return `<button type="button" data-action="float-date" data-id="${d}" aria-label="${fmt(d,true)}" aria-pressed="${d===chosen}" ${d===today()?'aria-current="date"':''} ${blocked(d)?'disabled':''}>${i+1}</button>`;
    }).join('')}</div>
    <div class="float-foot">${dateFrom||dateTo?button('dates-clear','Clear both dates','','link'):''}${button('close-float','Close','','link')}</div>`;
}
function installedMenu() {
  const now=Number(today().slice(0,4)), known=queue(page).map(M.installed).filter(i=>i&&i.lo);
  const from=Math.min(now,...known.map(i=>i.lo));
  return `<div class="stack">${selectField('Show','floatInstalled',option('','All years',installYear)+option('none','Not recorded',installYear)+
      Array.from({length:now-from+1},(_,i)=>String(now-i)).map(y=>option(y,y,installYear)).join(''))}
    <p class="small muted">A year also finds customers who gave a range that covers it.</p>
    <div class="row">${button('float-sort','Newest first','installed-new',leadOrder==='installed-new'?'primary':'')}${button('float-sort','Oldest first','installed-old',leadOrder==='installed-old'?'primary':'')}</div>
    <div class="float-foot">${installYear?button('year-clear','Clear year','','link'):''}${button('close-float','Close','','link')}</div></div>`;
}
function filtersChanged() {
  for(const [kind,label,d] of [['start','Start date',dateFrom],['end','End date',dateTo]]) {
    const b=view.querySelector(`[data-action=float][data-id=${kind}]`);
    if(b) {b.innerHTML=dateText(d);b.setAttribute('aria-label',label+', '+(d?dmy(d):'not set'));}
  }
  const sort=view.querySelector('[name=leadOrder]');
  if(sort) sort.value=leadOrder;
  if($('#list')) $('#list').innerHTML=listRows();
}
function leadTable(rows) {
  const doubled=M.duplicateIds(state);
  return `<div class="table-scroll sheet-scroll" tabindex="0" aria-label="Lead table"><table class="lead-sheet"><thead><tr><th scope="col">Submitted (UK)</th><th scope="col">Customer</th><th scope="col">Postcode</th><th scope="col">Telephone</th><th scope="col">Source</th><th scope="col">Enquiry</th><th scope="col"><button type="button" class="col-menu${installYear||leadOrder.startsWith('installed')?' on':''}" data-action="float" data-id="installed" aria-haspopup="dialog" title="Sort or filter by installation year">Installed <span aria-hidden="true">▾</span></button></th><th scope="col">Status</th><th scope="col">Activity</th><th scope="col">Action</th></tr></thead><tbody>
  ${rows.length?'':'<tr><td colspan="10" class="empty">No matching leads in this queue.</td></tr>'}${rows.map(x=>{
    const a=x.source,w=x.work,d=M.due(w.callback);
    const activity=w.status==='Deal'&&w.sale ? `${money(w.sale.value)} · ${w.sale.date?fmt(w.sale.date):'date not set'} · ${esc(seller(x,w.sale.rep))}`:
      w.status==='Booked'?appointmentLabel(x)||dayOnly(x)||'No visit date recorded':esc(callSummary(x));
    return `<tr><td class="submitted">${submitted(x)}</td><td>${button('detail',esc(customer(x)),x.id,'link')}</td><td>${esc(a.postcode)}</td><td class="telephone">${esc(M.phone(a.phone)||'—')}</td><td>${sourcePill(x)}</td><td>${enquiryCell(x)}</td><td>${installedCell(x)}</td><td>${pill(w.status)} ${page==='In house'?'':housePill(x)} ${inbound(x)?pill('Called us','amber'):''} ${doubled.has(x.id)?pill('Duplicate?','amber'):''} ${w.status==='Follow-up'&&d?pill(d,d==='Overdue'?'red':'amber'):''}</td>
    <td title="${esc(w.calls.map(c=>when(c.at)+' '+c.outcome).join('\n'))}">${activity}${w.status==='Follow-up'&&w.callback?' · '+fmt(w.callback.date)+(w.callback.time?' '+esc(w.callback.time):''):''}</td><td>${w.status==='Trash'?button('restore','Restore',x.id):button('call','Log call',x.id)+(w.inHouse||['Dead','Deal'].includes(w.status)?'':' '+houseButton(x))}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function list() {
  const descriptions={'In house':'Worked on by us instead of a rep. Leads stay here until they become a deal or go dead.','Find lead':'Search across all active queues',Trash:'Excluded from queues, the calendar and reports. Restore at any time.',Booked:'Upcoming visits first, then any with no date, then past visits'};
  return header(page,descriptions[page]||'',page==='Booked'?button('external','Add external appointment','','primary'):page==='Trash'?'':button('lead-new','Add lead','','primary'))+
    `<div class="filters queue-filters">${nameField('Find postcode','postcodeSearch',postcodeSearch,'id="postcode-search" type="search" placeholder="e.g. EH3 9DR" autocomplete="off"')}
    ${nameField('Search leads','search',search,'id="search" type="search" placeholder="Name, phone or email"')}
    ${selectField('Sort by','leadOrder',option('newest','Newest submitted first',leadOrder)+option('postcode','Postcode A–Z',leadOrder)+option('installed-new','Installed: newest first',leadOrder)+option('installed-old','Installed: oldest first',leadOrder))}
    ${dateField('Start date','start',dateFrom)}${dateField('End date','end',dateTo)}
    </div><div id="list">${listRows()}</div>`;
}
function listRows() {
  const all=queue(page);
  const rows=M.sortLeads(M.filterLeads(M.findPostcode(all,postcodeSearch),{from:dateFrom,to:dateTo,year:installYear}).filter(x=>matches(x,search.trim())),leadOrder);
  const count=`<p class="small muted result-count" role="status">${rows.length} of ${all.length} records${dateFrom||dateTo?' · '+button('dates-clear','Clear dates','','link'):''}${installYear?` · Installed: ${installYear==='none'?'not recorded':installYear} ${button('year-clear','Clear year','','link')}`:''}</p>`;
  if (page!=='Booked' || !rows.length) return count+leadTable(rows);
  // Today onwards first, then visits with no date, then past visits, latest first.
  const now=today(), group=d=>!d?1:d>=now?0:2;
  const days=[...new Set(rows.map(visitDay))].sort((a,b)=>group(a)-group(b)||(group(a)===2?b.localeCompare(a):a.localeCompare(b)));
  return count+days.map(day=>`<h2 class="day">${day?fmt(day,true):'No visit date recorded'}</h2>`+leadTable(rows.filter(x=>visitDay(x)===day))).join('');
}
function settings() {
  function people(label,list) {
    return `<section class="panel stack"><h2>${label}</h2>
    ${state[list].map(p=>`<div class="row listline"><form class="row" data-form="rename" data-list="${list}" data-id="${esc(p.id)}"><input name="name" value="${esc(p.name)}" aria-label="${esc(p.name)} display name" required maxlength="50">${submit('Rename')}<p class="statusline" role="alert"></p></form>${button('person-toggle',p.active?'Deactivate':'Reactivate',list+'|'+p.id)}${!p.active?pill('Inactive'):''}</div>`).join('')}
    <form class="stack" data-form="add-person" data-list="${list}">${nameField('Add '+(list==='reps'?'rep':'booker'),'name','','required maxlength="50"')}${formEnd('Add')}</form></section>`;
  }
  return header('Settings','Reps, bookers and logins')+
    `<div class="grid">${people('Sales reps','reps')}${people('Bookers','bookers')}
    <section class="panel stack"><h2>This computer</h2>
    <label class="check"><input type="checkbox" name="mute" ${muted()?'checked':''}> Mute new-lead alerts</label>
    <p class="small muted">Signed in as ${esc(me.name)} (${esc(me.email)}). A booking you make is credited to you if a booker above has the same name.</p></section>
    ${me.role==='admin'?`<section class="panel stack" id="logins"><h2>Logins</h2><p class="small muted">Everyone here can see and change all leads. Only admins can manage logins and download a backup.</p>
    <div id="login-list"><p class="small muted">Loading…</p></div>
    <form class="stack" data-form="login-add">${nameField('Name','name','','required maxlength="50" autocomplete="off"')}${nameField('Email','email','','type="email" required autocomplete="off"')}${formEnd('Add login')}</form></section>
    <section class="panel stack"><h2>Backup</h2><p class="small muted">Downloads every lead, booking and spend entry as one file. It holds customer details, so keep it somewhere safe.</p><div class="row">${button('export','Download backup')}</div></section>`:''}</div>`;
}
const adsMoney = v => v===null?'—':money(v);
function marketingRows() {
  const leads=M.sortLeads(M.active(state).filter(x=>x.origin==='Tracker'&&
    x.source.received>=adsFrom&&x.source.received<=adsTo&&matches(x,adsQuery.trim())),'newest');
  if(!leads.length)return empty('No leads match this date range and search.');
  return `<div class="table-scroll ads-leads" tabindex="0" aria-label="Lead marketing sources"><table><thead><tr><th scope="col">Submitted (UK)</th><th scope="col">Lead</th><th scope="col">Postcode</th><th scope="col">Marketing source</th><th scope="col">Campaign</th><th scope="col">Service</th><th scope="col">Action</th></tr></thead><tbody>
  ${leads.map(x=>{
    const a=M.marketing(x);
    return `<tr><td>${submitted(x)}</td><td>${esc(customer(x))}</td><td>${esc(x.source.postcode)}</td><td>${esc(a.channel||'Unknown')}</td><td>${esc(a.campaign||'—')}</td><td>${esc(x.work.service||'—')}</td><td>${button('marketing-edit','Edit source',x.id,'link')}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function adsData() {
  const metrics=M.adsReport(state,adsFrom,adsTo,today());
  const spends=state.adSpend.filter(e=>e.date>=adsFrom&&e.date<=adsTo).sort((a,b)=>b.date.localeCompare(a.date));
  return header('Ads data','What each campaign costs and brings in',button('spend-edit','Add ad spend','','primary'))+
    `<div class="stack ads-workspace">
    <form class="panel ads-filters" data-form="ads-filter">${nameField('From','from',adsFrom,'type="date" required')}
    ${nameField('To','to',adsTo,'type="date" required')}${submit('Apply dates')}<p class="statusline" role="alert"></p></form>
    <section class="panel stack"><h2>Campaign performance</h2><p class="small muted">Spend and lead submissions use the selected dates. Each lead counts once if it booked an appointment or became a deal by today. Booked appointments include cancellations and no-shows. A dash means spend is missing or there are zero outcomes.</p>
    ${metrics.length?`<div class="table-scroll" tabindex="0" aria-label="Campaign performance"><table><thead><tr><th scope="col">Source</th><th scope="col">Campaign</th><th scope="col">Leads</th><th scope="col">Booked</th><th scope="col">Deals</th><th scope="col">Spend</th><th scope="col">Cost / appointment</th><th scope="col">Cost / deal</th></tr></thead><tbody>
    ${metrics.map(r=>`<tr><td>${esc(r.channel||'Unknown')}</td><td>${esc(r.campaign||'—')}</td><td>${r.leads}</td><td>${r.appointments}</td><td>${r.deals}</td><td>${adsMoney(r.spend)}</td><td><strong>${adsMoney(r.cpa)}</strong></td><td><strong>${adsMoney(r.cpd)}</strong></td></tr>`).join('')}</tbody></table></div>`:empty('No campaign activity in these dates.')}</section>
    <section class="panel stack"><div class="row between"><h2>Lead marketing sources</h2>${nameField('Find lead','adsQuery',adsQuery,'id="ads-query" type="search" placeholder="Name or postcode"')}</div>
    <div id="ads-marketing-rows">${marketingRows()}</div></section>
    <section class="panel stack"><h2>Spend entered</h2><p class="small muted">Use the same platform and campaign on spend and leads. Enter one total per day and campaign. Leave campaign blank on both if you only track spend by platform.</p>
    ${spends.length?`<div class="table-scroll" tabindex="0" aria-label="Recorded ad spend"><table><thead><tr><th scope="col">Date</th><th scope="col">Platform</th><th scope="col">Campaign</th><th scope="col">Spend</th><th scope="col">Action</th></tr></thead><tbody>
    ${spends.map(e=>`<tr><td>${fmt(e.date,true)}</td><td>${esc(e.channel)}</td><td>${esc(e.campaign||'—')}</td><td>${money(e.value)}</td><td>${button('spend-edit','Edit spend',M.spendKey(e),'link')}</td></tr>`).join('')}</tbody></table></div>`:empty('No ad spend entered in these dates.')}</section>
    </div>`;
}
function marketingForm(x) {
  const a=M.marketing(x);
  modal('Marketing source · '+customer(x),`<form class="stack" data-form="marketing" data-id="${esc(x.id)}">
    <p class="small muted">Use the original ad source when it’s known. Campaign names match against spend entries.</p>
    ${selectField('Marketing source','channel',option('','Unknown',a.channel)+M.marketingSources.map(v=>option(v,v,a.channel)).join(''))}
    ${nameField('Campaign name or ID','campaign',a.campaign,'maxlength="100"')}
    ${formEnd('Save source',button('close','Cancel'))}</form>`);
}
function spendForm(entry) {
  const key=entry?M.spendKey(entry):'';
  modal(entry?'Edit ad spend':'Add ad spend',`<form class="stack" data-form="spend" data-key="${esc(key)}">
    ${nameField('Date','date',entry?.date||adsTo,'type="date" required')}
    ${selectField('Platform','channel',option('','Choose platform',entry?.channel)+M.paidSources.map(v=>option(v,v,entry?.channel)).join(''),'required')}
    ${nameField('Campaign name or ID','campaign',entry?.campaign,'maxlength="100"')}
    ${nameField('Spend (£)','value',entry?.value,'type="number" min="0" step="0.01" required')}
    ${formEnd('Save spend',entry?button('spend-remove','Remove entry',key):button('close','Cancel'))}</form>`);
}
function serviceFields(x,label) {
  const value=x.work.service||'';
  const selection=value&&!M.services.includes(value)?'custom':value;
  return `${selectField(label,'service',option('','Not recorded',selection)+M.services.map(v=>option(v,v,selection)).join('')+
    option('custom','Other · type your own',selection))}
    <div data-custom-service ${selection==='custom'?'':'hidden'}>
    ${nameField('Custom service','customService',selection==='custom'?value:'','maxlength="100"')}</div>`;
}
function readService(data) {
  const value=data.service==='custom'?data.customService.trim():data.service;
  if(data.service==='custom'&&!value)throw Error('Enter the custom service.');
  return value;
}
function render() {
  hideLeadPreview();closeFloat();
  renderNav();
  view.innerHTML=page==='Dashboard'?dashboard():page==='Reports'?reports():page==='Ads data'?adsData():page==='Calendar'?calendar():page==='Settings'?settings():list();
  if(page==='Settings'&&me.role==='admin') loadLogins();
}
const back = id => button('detail','Back to lead',id);
function detail(x) {
  const a=x.source,w=x.work, trashed=w.status==='Trash';
  const next= w.appointment;
  const due=M.due(w.callback);
  const statusChoices=['New','Called','Quotes','No answer','Dead','Booked','Follow-up','Deal'];
  const history=[...w.history].reverse();
  const calls=[...w.calls].sort((a,b)=>b.at.localeCompare(a.at));
  modal(customer(x),`<div class="stack">
    <div class="row">${sourcePill(x)}${pill(w.status)}${housePill(x)}${inbound(x)?pill('Called us','amber'):''}${due&&w.status==='Follow-up'?pill(due,due==='Overdue'?'red':'amber'):''}</div>
    <section class="panel stack"><div class="grid">
    <div><h3>Postcode</h3><p>${esc(a.postcode||'—')}</p></div><div><h3>Submitted (UK)</h3><p>${x.origin==='Tracker'?submitted(x,true):'Manual appointment'}</p></div>
    <div><h3>Phone</h3><p>${a.phone?`<a href="tel:${esc(a.phone.replace(/[^+\d]/g,''))}">${esc(a.phone)}</a>`:'—'}</p></div><div><h3>Email</h3><p>${a.email?`<a href="mailto:${esc(a.email)}">${esc(a.email)}</a>`:'—'}</p></div></div>
    ${a.subject?`<h3>${esc(a.subject)}</h3>`:''}${a.issue?`<p class="wrap">${esc(a.issue)}</p>`:''}
    ${original(a)}
    ${dayOnly(x)&&w.status==='Booked'?`<p class="hint">${esc(dayOnly(x))}. Use Book appointment to put it in the calendar.</p>`:''}
    ${x.origin==='Tracker'?selectField('Region (manual classification)','region',option('Other','Rest of UK',a.region)+option('Scotland','Scotland',a.region),`data-id="${esc(x.id)}" ${trashed?'disabled':''}`):''}</section>
    ${!trashed?`<div class="row">${button('call','Log call',x.id,'primary')}${button('booking',next?.state==='Scheduled'?'Reschedule':w.inHouse?'Book with a rep':'Book appointment',x.id)}${button('sale',w.sale?'Edit sale':'Record deal',x.id)}${['Dead','Deal'].includes(w.status)?'':w.inHouse?button('house-off','Back to rep leads',x.id):houseButton(x,'Work in house')}
    ${!w.sale?selectField(w.inHouse?'Change status':'Move to','status',option('',w.inHouse?'Choose status…':'Choose queue…','')+statusChoices.filter(s=>s!==w.status).map(s=>option(s,s,'')).join(''),`data-id="${esc(x.id)}"`):''}</div>`:button('restore','Restore to '+esc(w.previous),x.id,'primary')}
    ${w.callback?`<section class="panel"><h3>Callback</h3><p>${fmt(w.callback.date,true)}${w.callback.time?' · '+esc(w.callback.time):''} ${due?pill(due,due==='Overdue'?'red':'amber'):''}</p></section>`:''}
    ${next?`<section class="panel stack"><h3>Appointment · ${esc(next.state)}</h3><p>${fmt(next.date,true)} at ${appointmentLabel(x)} · ${sourcePill(x)}</p>
    <p class="small muted">Booking created ${when(next.created)} · ${esc(named('bookers',next.booker))}</p>
    ${!trashed&&next.state==='Scheduled'?`<div class="row">${button('end','Cancel appointment',x.id)}${button('end','Mark no-show',x.id)}</div>`:''}</section>`:''}
    <section class="panel stack"><div class="row between"><div><h3>${w.sale?'Service purchased':'Service requested'}</h3><p>${esc(w.service||'Not recorded')}</p></div>
    ${trashed?'':button('service-edit','Edit service',x.id)}</div>
    <div class="row between"><div><h3>Installed</h3><p>${esc(M.installed(x)?.label||'Not recorded')}</p></div>
    ${trashed?'':button('installed-edit','Edit year',x.id)}</div></section>
    ${w.sale?`<section class="panel"><h3>Sale</h3><p>${money(w.sale.value)} · ${w.sale.date?fmt(w.sale.date,true):'Sale date not set, so it is missing from the sales totals'} · ${esc(seller(x,w.sale.rep))} · ${sourcePill(x)}</p></section>`:''}
    <section class="panel stack"><h3>Working notes</h3>${trashed?`<p class="wrap">${esc(w.notes||'No notes')}</p>`:`<label>Notes save as you type<textarea rows="4" name="notes" data-id="${esc(x.id)}">${esc(w.notes)}</textarea></label>`}
    ${w.status==='Quotes'?button('quote','Write WhatsApp message',x.id):''}</section>
    ${!trashed&&M.duplicates(state,x).length?`<section class="panel stack"><h3>Possible duplicates</h3><p>These leads share a phone number or email. Review both before combining or discarding.</p>${M.duplicates(state,x).map(y=>`<div class="row">${button('detail',esc(customer(y))+' · '+esc(y.source.postcode),y.id,'link')}
    <button data-action="combine" data-id="${esc(x.id)}" data-other="${esc(y.id)}">Combine into this lead</button></div>`).join('')}</section>`:''}
    <section class="panel"><h3>${esc(callSummary(x))}</h3>${calls.length?`<ol class="history">${calls.map(c=>`<li><time>${when(c.at)}</time> · ${esc(c.outcome)}${c.by?' · '+esc(c.by):''}${c.callback?' · callback '+fmt(c.callback.date,true)+' '+esc(c.callback.time):''}</li>`).join('')}</ol>`:''}</section>
    <details class="panel"><summary>Record history (${history.length})</summary><ol class="history">${history.map(e=>`<li><time>${when(e.at)}</time> · ${esc(e.event)}${e.by?' · '+esc(e.by):''}${e.appointment?' · '+fmt(e.appointment.date,true)+' '+esc(e.appointment.time)+' · '+esc(named('reps',e.appointment.rep)):''}${e.override?' · clash overridden':''}${e.sale?' · '+money(e.sale.value)+' · '+fmt(e.sale.date,true)+' · '+esc(seller(x,e.sale.rep)):''}</li>`).join('')}</ol></details>
    ${trashed?'':`<div class="modal-actions">${button('trash','Move to Trash',x.id)}</div>`}</div>`);
}
function callForm(x, follow=false) {
  const old=x.work.callback;
  modal(follow?'Schedule callback':'Log call · '+customer(x),`<form class="stack" data-form="${follow?'follow':'call'}" data-id="${esc(x.id)}">
    ${follow?'':selectField('Outcome','outcome',['No answer','Spoke to them','Need to call back','Wants quote'].map(o=>option(o,o,'No answer')).join(''))}
    <div id="callback-fields" ${follow?'':'hidden'}>${nameField('Callback date','date',old?.date||today(),'type="date"')}${nameField('Time (optional)','time',old?.time||'','type="time"')}</div>
    ${formEnd(follow?'Save callback':'Save call',back(x.id))}</form>`);
}
function bookingForm(x) {
  const b=x?.work.appointment, extra=!x, external=extra || x.origin!=='Tracker';
  const defaultBooker=external?'':myBooker();
  const booker=b?.booker ?? (state.bookers.some(p=>p.id===defaultBooker&&p.active)?defaultBooker:'');
  modal(extra?'Add external appointment':b?.state==='Scheduled'?'Reschedule appointment':'Book appointment',
    `<form class="stack" data-form="booking" data-id="${esc(x?.id)}">
    ${extra?`<div class="grid">
      ${selectField('Origin','origin',option('','Choose type','')+['Data','Existings'].map(o=>option(o,o,'')).join(''),'required')}
      ${nameField('Full postcode','postcode','','required maxlength="12" autocomplete="off"')}
      ${nameField('Customer name (optional)','customer','','maxlength="100"')}
      ${nameField('Phone (optional)','phone','','type="tel" maxlength="30"')}
      <div class="fieldwide">${textarea('Notes (optional)','notes','','maxlength="5000"')}</div></div>`:''}
    <div class="grid">${nameField('Appointment date','date',b?.date||(page==='Calendar'?agendaDate:today()),'type="date" required')}
    ${selectField(external?'Booker / telemarketer (optional)':'Booker','booker',options(eligible('bookers',[booker]),booker,'Unassigned'))}</div>
    <div class="grid" id="rep-time">
      ${selectField('Rep','rep',options(eligible('reps',[b?.rep]),b?.rep||''),'required')}
      ${nameField('Appointment start time','time',b?.time||'','type="time" required')}
    </div><div id="day-preview"></div><p id="booking-selection" class="booking-selection" role="status"></p>
    <div id="conflict"></div>
    ${formEnd('Save appointment',x?back(x.id):button('close','Cancel'))}</form>`,true);
  syncBooking(true);
}
function bookingWarnings(s,id,b) {
  return [...M.conflicts(s,id,b).map(x=>({
    key:x.id+':'+x.work.appointment.date+':'+x.work.appointment.time,
    label:x.source.postcode+' at '+x.work.appointment.time
  })),...M.availability(s,b)];
}
function showBookingDrop(f,b,clash) {
  const chosen=b.rep&&M.validDate(b.date)&&M.validTime(b.time);
  f.querySelectorAll('.booking-slot').forEach(slot=>{
    slot.setAttribute('aria-pressed',String(Boolean(chosen&&slot.dataset.id===b.rep&&slot.dataset.time===b.time)));
  });
  const lead=lookup(f.dataset.id);
  const label=lead ? lead.source.postcode+' · '+customer(lead) : 'External appointment';
  f.querySelectorAll('.booking-drop[data-rep]').forEach(card=>{
    const travel=card.nextElementSibling;
    const from=Number(card.dataset.start), to=Number(card.dataset.end);
    const start=chosen?M.minutes(b.time):0;
    const show=chosen&&card.dataset.rep===b.rep&&start>=from&&start<to;
    card.hidden=!show;
    travel.hidden=!show||start+60>=to;
    if(!show)return;
    const position=(el,a,z)=>{
      el.style.top=100*(a-from)/(to-from)+'%';
      el.style.height=100*(Math.min(z,to)-a)/(to-from)+'%';
      el.classList.toggle('rota-clash',clash);
    };
    position(card,start,start+60);
    card.firstElementChild.textContent=b.time+' · '+label;
    card.lastElementChild.textContent=clash?'Clash · Review before saving':'Selected · Ready to save';
    if(!travel.hidden) position(travel,start+60,start+120);
  });
  $('#booking-selection').textContent=chosen?
    `Selected: ${named('reps',b.rep)} · ${longDate(b.date)} at ${b.time}`:'Select a timeslot or enter a rep and time.';
}
function syncBooking(refreshDay) {
  const f=dialog.querySelector('[data-form=booking]');
  const b=fields(f);
  const hasDate=M.validDate(b.date);
  const group=$('#rep-time');
  group.hidden=!hasDate;
  group.querySelectorAll('select,input').forEach(x=>x.disabled=!hasDate);
  const board=$('#day-preview');
  const drop=board.querySelector('.booking-drop');
  const outside=drop&&M.validTime(b.time)&&(M.minutes(b.time)<Number(drop.dataset.start)||
    Math.min(M.minutes(b.time)+120,1440)>Number(drop.dataset.end));
  if(refreshDay||outside) board.innerHTML=hasDate?
    `<div class="row between booking-day"><h3>${longDate(b.date)}</h3>${button('booking-hours',f.dataset.fullDay==='true'?'Show working day':'Show 24 hours')}</div>
    <p class="small muted">Select a start time under a rep, or use the fields above. The booking reserves one hour for the appointment and one hour for travel.</p>
    ${timetable(b.date,f.dataset.id,{...b,fullDay:f.dataset.fullDay==='true'})}`:
    '<p class="hint">Choose a date to see the full day across all reps.</p>';
  const overlap=hasDate&&b.rep&&M.validTime(b.time)?bookingWarnings(state,f.dataset.id,b):[];
  $('#conflict').innerHTML=overlap.length?`<div class="warning" role="alert"><strong>Booking clash</strong><p>The appointment and travel conflict with: ${overlap.map(x=>esc(x.label)).join('; ')}.</p></div>`:'';
  const save=f.querySelector('[type=submit]');
  save.textContent=overlap.length?'Book anyway':'Save appointment';
  save.classList.toggle('danger',Boolean(overlap.length));
  save.disabled=!hasDate;
  f.dataset.overlaps=JSON.stringify(overlap.map(x=>x.key).sort());
  showBookingDrop(f,b,Boolean(overlap.length));
}
function saleForm(x) {
  const d=x.work.sale, rep=d?.rep||x.work.appointment?.rep||'';
  modal(d?'Edit sale':'Record deal · '+customer(x),`<form class="stack" data-form="sale" data-id="${esc(x.id)}">
    <p>${sourcePill(x)}</p><div class="grid">
    ${x.work.inHouse?selectField('Sold by','rep',option('','In house',rep)+eligible('reps',[rep]).map(r=>option(r.id,r.name,rep)).join('')):selectField('Sales rep','rep',options(eligible('reps',[rep]),rep),'required')}
    ${nameField('Sale value (£)','value',d?.value,'type="number" min="0.01" step="0.01" required')}
    ${nameField('Actual sale date','date',d?d.date:today(),'type="date" required')}</div>
    ${serviceFields(x,'Service purchased')}
    ${formEnd('Save deal',back(x.id))}</form>`);
}
function waNumber(value) {
  const n=M.phone(value).replace(/^0(?=\d{10}$)/,'44');
  return /^447\d{9}$/.test(n)?n:'';
}
function quoteForm(x) {
  const q=x.work.quote, a=x.source;
  const draft=q?.draft||`Hi${a.name?' '+a.name.trim().split(/\s+/)[0]:''}, it’s L&R Renewables. Thanks for speaking to us about your solar system${a.postcode?' at '+a.postcode:''}. Could you send a photo of your current setup so we can prepare your quote?`;
  modal('WhatsApp message · '+customer(x),`<form class="stack" data-form="quote" data-id="${esc(x.id)}">
    <p class="hint">${waNumber(a.phone)?'Open in WhatsApp puts this message in a chat with the customer. Nothing is sent until you press send there.':'This lead has no UK mobile number, so it can’t be opened in WhatsApp.'}</p>
    ${textarea('Message','draft',draft,'required maxlength="5000"')}
    <p class="statusline" role="alert"></p><div class="modal-actions">${back(x.id)}
    <button name="intent" value="Draft">Save draft</button>${waNumber(a.phone)?'<button class="primary" name="intent" value="Open">Open in WhatsApp</button>':''}</div></form>`);
}
function leadForm() {
  modal('Add lead',`<form class="stack" data-form="lead"><div class="grid">
    ${selectField('Source','channel',option('','Choose source','')+M.sources.map(v=>option(v,v,'')).join(''),'required')}
    ${nameField('Name','customer','','maxlength="200" autocomplete="off"')}
    ${nameField('Phone','phone','','type="tel" maxlength="50" autocomplete="off"')}
    ${nameField('Email','email','','type="email" maxlength="200" autocomplete="off"')}
    ${nameField('Postcode','postcode','','maxlength="12" autocomplete="off"')}
    ${selectField('Marketing source','marketing',option('','Unknown','')+M.marketingSources.map(v=>option(v,v,'')).join(''))}
    <div class="fieldwide">${textarea('Enquiry','issue','','maxlength="5000"')}</div></div>
    ${formEnd('Add lead',button('close','Cancel'))}</form>`);
}
function confirmForm(title,body,kind,id='',label='Confirm',other='') {
  modal(title,`<form class="stack" data-form="${kind}" data-id="${esc(id)}" data-other="${esc(other)}"><p>${body}</p>${formEnd(label,id?back(id):button('close','Cancel'))}</form>`);
}
function alerts() {
  const rows=unseen().sort((a,b)=>arrived(b).localeCompare(arrived(a)));
  modal('New leads',`<div class="stack"><p>${rows.length?'Leads that arrived since you last cleared this list.':'Nothing new since you last cleared this list.'}</p>
  ${rows.slice(0,50).map(x=>`<section class="panel stack"><div class="row">${button('detail',esc(customer(x))+' · '+esc(x.source.postcode||'no postcode'),x.id,'link')}${sourcePill(x)}</div><p class="wrap">${esc(x.source.issue)}</p><p class="small muted">${submitted(x)}</p></section>`).join('')}
  ${rows.length>50?`<p class="muted">And ${rows.length-50} more in the New and Scotland lists.</p>`:''}
  ${rows.length?`<div class="modal-actions">${button('alerts-seen','Clear this list','','primary')}</div>`:''}</div>`);
}
function fields(f) {return Object.fromEntries(new FormData(f));}
function handleError(err,form) {
  const message=err.message;
  const status=form?.querySelector('.statusline');
  if(status) status.textContent=message; else notify(message);
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('button[data-action]');
  if(!b)return;
  const {action,id,other}=b.dataset;
  const x=lookup(id);
  try {
    switch(action) {
      case 'page': page=id;search='';postcodeSearch='';dateFrom='';dateTo='';installYear='';render();window.scrollTo(0,0);break;
      case 'day': page='Calendar';calendarMode='day';agendaDate=id;monthCursor='';render();break;
      case 'calendar-date': agendaDate=id;monthCursor='';render();break;
      case 'calendar-month': monthCursor=id;render();break;
      case 'calendar-mode': calendarMode=id;render();break;
      case 'calendar-hours': fullDay=!fullDay;render();break;
      case 'rota-edit': rotaForm(id,M.periods(agendaDate)[1].start);break;
      case 'rota-copy': {
        const monday=dialog.querySelector('[data-form=rota]').dataset.monday;
        rotaForm(id,monday,M.add(monday,-7));break;
      }
      case 'block-new': blockForm(id,b.dataset.date||agendaDate);break;
      case 'block-edit': {
        const block=state.blocks.find(v=>v.id===id);
        if(!block)throw Error('This time block was already removed.');
        blockForm(block.rep,block.date,block);break;
      }
      case 'block-remove':
        modal('Remove time block?',`<form class="stack" data-form="remove-block" data-block="${esc(id)}"><p>The rep’s rota and existing appointments still apply.</p>${formEnd('Remove block',button('block-edit','Back',id))}</form>`);break;
      case 'close': dialog.close();break;
      case 'detail': detail(x);break;
      case 'call': callForm(x);break;
      case 'booking': bookingForm(x);break;
      case 'booking-slot': {
        const f=b.closest('[data-form=booking]');
        f.elements.rep.value=id;
        f.elements.time.value=b.dataset.time;
        syncBooking(false);
        if(!b.isConnected) f.querySelector('.booking-slot[aria-pressed=true]')?.focus({preventScroll:true});
        break;
      }
      case 'booking-hours': {
        const f=b.closest('[data-form=booking]');
        f.dataset.fullDay=String(f.dataset.fullDay!=='true');
        syncBooking(true);
        f.querySelector('[data-action=booking-hours]').focus();
        break;
      }
      case 'external': bookingForm();break;
      case 'enquiry': enquiry(x);break;
      case 'installed-edit': installedForm(x,b.dataset.from||'');break;
      case 'float': openFloat(id,b);break;
      case 'close-float': closeFloat(true);break;
      case 'float-month': floating.month=id;drawFloat();floating.el.querySelector(`[aria-label="${b.getAttribute('aria-label')}"]:not(:disabled)`)?.focus();break;
      case 'float-date':
        if(floating.kind==='start') dateFrom=id; else dateTo=id;
        filtersChanged();closeFloat(true);break;
      case 'float-sort': leadOrder=id;filtersChanged();closeFloat(true);break;
      case 'dates-clear': dateFrom='';dateTo='';filtersChanged();closeFloat(true);break;
      case 'year-clear': installYear='';filtersChanged();closeFloat(true);break;
      case 'house-on':
      case 'house-off': {
        const on=action==='house-on';
        await change(s=>{
          const y=s.items.find(v=>v.id===id);
          if(!y||y.work.status==='Trash') throw Error('This record is no longer available.');
          M.setInHouse(s,y,on);
        },on?'Moved to In house':'Moved back to rep leads');
        if(dialog.open) detail(lookup(id));
        break;
      }
      case 'sale': saleForm(x);break;
      case 'service-edit':
        modal(x.work.sale?'Service purchased':'Service requested',`<form class="stack" data-form="service" data-id="${esc(id)}">
          ${serviceFields(x,x.work.sale?'Service purchased':'Service requested')}${formEnd('Save service',back(id))}</form>`);break;
      case 'marketing-edit': marketingForm(x);break;
      case 'spend-edit': spendForm(state.adSpend.find(e=>M.spendKey(e)===id));break;
      case 'spend-remove':
        modal('Remove spend entry?',`<form class="stack" data-form="remove-spend" data-key="${esc(id)}">
          <p>This removes the entry from campaign cost calculations.</p>${formEnd('Remove spend',button('spend-edit','Back',id))}</form>`);break;
      case 'quote': quoteForm(x);break;
      case 'alerts': alerts();break;
      case 'alerts-seen': localStorage.setItem('lead-desk-seen',new Date().toISOString());renderNav();dialog.close();break;
      case 'lead-new': leadForm();break;
      case 'trash':
        confirmForm('Move to Trash?',x.work.sale?'This removes the lead and its associated deal from sales and conversion reports. Restoring brings back the original status and all details.':'This removes the record from queues, the calendar and reports. You can restore its original status and details.',action,id,'Move to Trash');break;
      case 'restore': {
        const a=x.work.appointment;
        const clash=a?.state==='Scheduled'&&bookingWarnings(state,id,a).length;
        if(clash) confirmForm('Restore with a booking clash?','The original appointment or travel now overlaps a booking or a period when the rep is unavailable.',action,id,'Restore anyway');
        else {await change(s=>M.restore(s,s.items.find(y=>y.id===id)),'Restored');if(dialog.open) detail(lookup(id));}
        break;
      }
      case 'end': {
        const status=b.textContent.startsWith('Cancel')?'Cancelled':'No-show';
        confirmForm(status==='Cancelled'?'Cancel appointment?':'Mark as no-show?','This frees the reserved appointment and travel time. The booking stays in history.',action,id,status==='Cancelled'?'Cancel appointment':'Mark no-show',status);break;
      }
      case 'combine': {
        const y=lookup(other);
        confirmForm('Combine duplicate?',`Keep ${esc(customer(x))} and copy notes and call history from ${esc(customer(y))}. The duplicate moves to Trash, including any associated appointment or sale. Review and keep the record with the appointment or sale you want to report.`,action,id,'Combine and trash duplicate',other);break;
      }
      case 'person-toggle': {
        const [list,pid]=id.split('|');
        await change(s=>{const p=s[list].find(p=>p.id===pid);p.active=!p.active;},'Availability updated');break;
      }
      case 'export': {
        const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
        const a=document.createElement('a');
        a.href=url;a.download='lead-desk-backup-'+today()+'.json';a.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);break;
      }
      case 'login-reset': await saveLogin(id,'',b);break;
      case 'login-remove':
        modal('Remove login?',`<form class="stack" data-form="login-remove" data-email="${esc(id)}"><p>${esc(id)} won’t be able to open the lead desk any more. Their past work stays.</p>${formEnd('Remove login',button('close','Cancel'))}</form>`);break;
      case 'signout': await sb.auth.signOut({scope:'local'});location.reload();break;
    }
  } catch(err) {handleError(err);}
});
document.addEventListener('change',async e=>{
  const el=e.target;
  try {
    if(el.name==='mute') {
      localStorage.setItem('lead-desk-mute',el.checked?'yes':'no');renderNav();
    } else if(el.name==='leadOrder') {
      leadOrder=el.value;$('#list').innerHTML=listRows();
    } else if(el.name==='floatMonth'||el.name==='floatYear') {
      const f=name=>floating.el.querySelector(`[name=${name}]`).value;
      floating.month=f('floatYear')+'-'+f('floatMonth');drawFloat();floating.el.querySelector(`[name=${el.name}]`).focus();
    } else if(el.name==='floatInstalled') {
      installYear=el.value;filtersChanged();closeFloat(true);
    } else if(el.name==='service') {
      const custom=el.form.querySelector('[data-custom-service]');
      custom.hidden=el.value!=='custom';
      custom.querySelector('input').required=!custom.hidden;
    } else if(el.name==='salesOrigin') {
      salesOrigin=el.value;render();view.querySelector('[name=salesOrigin]').focus();
    } else if(el.matches?.('[data-rota-mode]')) {
      el.closest('fieldset').querySelector('.rota-time-fields').hidden=el.value!=='Working';
    } else if(el.name==='allDay') {
      $('#block-times').hidden=el.checked;
    } else if(el.name==='region') {
      await change(s=>s.items.find(x=>x.id===el.dataset.id).source.region=el.value,'Region updated');
    } else if(el.name==='outcome') {
      $('#callback-fields').hidden=el.value!=='Need to call back';
      $('#callback-fields input[name=date]').required=el.value==='Need to call back';
    } else if(el.name==='status'&&el.value) {
      const x=lookup(el.dataset.id),status=el.value;
      el.value='';
      if(status==='Booked') bookingForm(x);
      else if(status==='Deal') saleForm(x);
      else if(status==='Follow-up') callForm(x,true);
      else {
        await change(s=>{
          const y=s.items.find(v=>v.id===x.id);
          y.work.status=status;y.work.callback=null;M.bump(s,y,'Moved to '+status);
        },'Queue updated');
        detail(lookup(x.id));
      }
    } else if(el.closest('[data-form=booking]')&&['date','rep','time'].includes(el.name)) syncBooking(el.name==='date');
  } catch(err) {handleError(err);}
});
document.addEventListener('input',e=>{
  const el=e.target;
  if(el.id==='ads-query') {
    adsQuery=el.value;
    $('#ads-marketing-rows').innerHTML=marketingRows();
  }
  if(el.id==='search'||el.id==='postcode-search') {
    if(el.id==='search') search=el.value;
    else postcodeSearch=el.value;
    $('#list').innerHTML=listRows();
  }
  if(el.name==='notes'&&el.dataset.id) {
    const id=el.dataset.id;
    pendingNotes ||= {id,el,was:lookup(id).work.notes};
    clearTimeout(pendingNotes.timer);
    pendingNotes.timer=setTimeout(saveNotes,700);
  }
});
// Notes save shortly after typing stops, and straight away when the lead is closed.
let pendingNotes=null;
async function saveNotes() {
  const p=pendingNotes;
  if(!p)return;
  pendingNotes=null;
  clearTimeout(p.timer);
  const value=p.el.value;
  try {
    await change(s=>{
      const w=s.items.find(x=>x.id===p.id).work;
      if(w.notes===value)return;
      // Somebody else edited these notes meanwhile: keep both.
      w.notes=w.notes===p.was?value:value+'\n\n'+'Also written at the same time:\n'+w.notes;
    },'Notes saved',{refresh:false});
    const now=lookup(p.id).work.notes;
    if(pendingNotes?.id===p.id) pendingNotes.was=now;
    else if(p.el.isConnected&&now!==value&&p.el.value===value) p.el.value=now;
  } catch(err) {
    notify('Notes not saved. '+err.message);
    if(!pendingNotes&&p.el.isConnected) pendingNotes=p;
  }
}
dialog.addEventListener('close',saveNotes);
document.addEventListener('focusout',e=>{if(e.target.name==='notes')saveNotes();});
window.addEventListener('beforeunload',e=>{if(pendingNotes){saveNotes();e.preventDefault();}});
document.addEventListener('submit',async e=>{
  const f=e.target;
  if(!f.dataset.form)return;
  e.preventDefault();
  if(f.dataset.busy)return;
  f.dataset.busy='yes';
  const intent=e.submitter?.value||'Draft';
  const {form,id,other,list}=f.dataset;
  const data=fields(f);
  let nextId=id, returnTo='detail';
  try {
    if(form==='ads-filter') {
      if(!M.validDate(data.from)||!M.validDate(data.to)||data.from>data.to) throw Error('Choose a valid start and end date.');
      adsFrom=data.from;adsTo=data.to;render();return;
    }
    if(form==='login-add') {await saveLogin(data.email.trim().toLowerCase(),data.name.trim(),e.submitter);return;}
    if(form==='login-remove') {await loginApi({action:'remove',email:f.dataset.email});dialog.close();notify('Login removed');loadLogins();return;}
    if(form==='quote'&&intent==='Open') window.open('https://wa.me/'+waNumber(lookup(id).source.phone)+'?text='+encodeURIComponent(data.draft.trim()),'_blank','noopener');
    await change(s=>{
      const x=s.items.find(y=>y.id===id);
      if(id&&!x&&form!=='rename') throw Error('This record is no longer available.');
      if(x?.work.status==='Trash'&&form!=='restore') throw Error('Restore this record before making changes.');
      switch(form) {
        case 'rota':
          M.saveRota(s,f.dataset.rep,f.dataset.monday,Array.from({length:7},(_,i)=>({
            mode:data['mode'+i],start:data['start'+i],end:data['end'+i]
          })));
          returnTo='close';break;
        case 'block':
          if(f.dataset.block&&!s.blocks.some(b=>b.id===f.dataset.block))throw Error('This time block was already removed.');
          M.saveBlock(s,{id:f.dataset.block,rep:data.rep,date:data.date,start:data.allDay?'00:00':data.start,
            end:data.allDay?'24:00':data.end,reason:data.reason.trim()});
          returnTo='close';break;
        case 'remove-block':
          s.blocks=s.blocks.filter(b=>b.id!==f.dataset.block);
          returnTo='close';break;
        case 'call':
        case 'follow': {
          const callback={date:data.date,time:data.time||''};
          if(form==='call') M.call(s,x,data.outcome,callback);
          else {
            if(!M.validDate(callback.date)||(callback.time&&!M.validTime(callback.time))) throw Error('Choose a valid callback date and time.');
            x.work.status='Follow-up';x.work.callback=callback;M.bump(s,x,'Callback scheduled');
          }
          break;
        }
        case 'lead': {
          if(!M.sources.includes(data.channel)) throw Error('Choose where the lead came from.');
          if(!data.phone.trim()&&!data.email.trim()) throw Error('Enter a phone number or an email address.');
          if(data.postcode.trim()&&!M.validPostcode(data.postcode)) throw Error('Enter a full UK postcode, or leave it blank.');
          const raw=M.normal(data.postcode).toUpperCase(), at=new Date();
          const lead=M.create('Tracker',{identity:'manual-'+M.id(),name:data.customer.trim(),channel:data.channel,phone:data.phone.trim(),email:data.email.trim(),
            postcode:raw?raw.slice(0,-3)+' '+raw.slice(-3):'',region:M.regionOf(raw),issue:data.issue.trim(),subject:'',
            marketingSource:data.marketing,marketingCampaign:'',received:M.london(at).date,receivedAt:at.toISOString()});
          M.bump(s,lead,'Added by hand');
          s.items.unshift(lead);
          nextId=lead.id;break;
        }
        case 'booking': {
          let lead=x;
          if(!lead) {
            if(!M.validPostcode(data.postcode)||!['Data','Existings'].includes(data.origin)) throw Error('Enter a full UK postcode and choose Data or Existings.');
            const raw=M.normal(data.postcode).toUpperCase();
            lead=M.create(data.origin,{identity:'manual-'+M.id(),name:data.customer.trim(),postcode:raw.slice(0,-3)+' '+raw.slice(-3),phone:data.phone.trim(),received:today()});
            lead.work.notes=data.notes.trim();
            s.items.unshift(lead);
          }
          const booking={date:data.date,time:data.time,rep:data.rep,booker:data.booker};
          const overlaps=bookingWarnings(s,lead.id,booking).map(v=>v.key).sort();
          if(overlaps.length && JSON.stringify(overlaps)!==f.dataset.overlaps) {
            state=s;
            if(!x) state.items.shift();
            syncBooking(true);
            throw Error('The timetable changed. Review the updated clash before booking.');
          }
          M.book(s,lead,booking,overlaps.length>0);
          nextId=lead.id;
          break;
        }
        case 'sale':
          x.work.service=readService(data);
          M.sell(s,x,{rep:data.rep,date:data.date,value:Number(data.value)});break;
        case 'service': x.work.service=readService(data);break;
        case 'installed':
          M.setInstalled(s,x,intent==='Original'?undefined:data.year.trim());
          if(f.dataset.from==='table') returnTo='close';
          break;
        case 'marketing':
          x.work.marketing={channel:data.channel,campaign:data.campaign.trim()};
          returnTo='close';break;
        case 'spend':
          if(!data.value)throw Error('Enter the amount spent.');
          M.saveSpend(s,{date:data.date,channel:data.channel,campaign:data.campaign.trim(),value:Number(data.value)},f.dataset.key);
          returnTo='close';break;
        case 'remove-spend':
          s.adSpend=s.adSpend.filter(e=>M.spendKey(e)!==f.dataset.key);
          returnTo='close';break;
        case 'end': M.endBooking(s,x,other);break;
        case 'trash': M.trash(s,x);returnTo='close';break;
        case 'restore': M.restore(s,x);break;
        case 'combine': {
          const y=s.items.find(v=>v.id===other);
          if(!y||!M.duplicates(s,x).some(v=>v.id===other)) throw Error('These leads no longer match.');
          if(y.work.notes) x.work.notes=[x.work.notes,'From '+customer(y)+': '+y.work.notes].filter(Boolean).join('\n\n');
          if(y.source.issue) x.work.notes=[x.work.notes,'Enquiry from '+customer(y)+': '+y.source.issue].filter(Boolean).join('\n\n');
          const keys=new Set(x.work.calls.map(c=>c.at+'|'+c.outcome));
          x.work.calls.push(...y.work.calls.filter(c=>!keys.has(c.at+'|'+c.outcome)));
          M.bump(s,x,'Combined with '+customer(y),{duplicate:y.id});
          M.trash(s,y);break;
        }
        case 'rename':
        case 'add-person': {
          const name=data.name.trim();
          if(!name) throw Error('Enter a name.');
          if(s[list].some(p=>p.id!==id&&p.name.toLowerCase()===name.toLowerCase()))throw Error('This name is already in the list.');
          if(form==='rename') s[list].find(p=>p.id===id).name=name;
          else s[list].push({id:M.id(),name,active:true});
          returnTo='none';break;
        }
        case 'quote': {
          const draft=data.draft.trim();
          if(!draft) throw Error('Write a message first.');
          x.work.quote={draft,state:intent==='Open'?'Approved':'Draft'};
          if(intent==='Open') M.bump(s,x,'Message opened in WhatsApp');
          returnTo=intent==='Open'?'detail':'quote';break;
        }
      }
    },form==='quote'&&intent==='Open'?'Finish sending it in WhatsApp':'Saved');
    if(returnTo==='detail') detail(lookup(nextId));
    if(returnTo==='quote') quoteForm(lookup(nextId));
    if(returnTo==='close') dialog.close();
  } catch(err){handleError(err,f);}
  finally {delete f.dataset.busy;}
});
const LOGIN_ERR={bad_email:'That email address doesn’t look right.',bad_name:'Enter their name.',is_admin:'Admin logins can’t be changed here.',not_allowed:'Only admins can manage logins.',not_found:'That login has already been removed.'};
async function loginApi(body) {
  const {data,error}=await sb.functions.invoke('staff',{body});
  if(!error)return data;
  let code='';
  try {code=(await error.context.json()).error;} catch {}
  throw Error(LOGIN_ERR[code]||'That didn’t work. Try again.');
}
async function loadLogins() {
  try {
    const {staff}=await loginApi({action:'list'}), box=$('#login-list');
    if(box) box.innerHTML=staff.map(p=>`<div class="row listline"><span><strong>${esc(p.name||p.email)}</strong> <span class="small muted">${esc(p.email)}</span></span>
      ${p.role==='admin'?pill('Admin'):button('login-reset','New password',p.email)+button('login-remove','Remove',p.email)}</div>`).join('');
  } catch(err) {if($('#login-list')) $('#login-list').textContent=err.message;}
}
function newPassword() {
  const set='abcdefghjkmnpqrstuvwxyz23456789';
  return [0,1,2].map(()=>[...crypto.getRandomValues(new Uint32Array(5))].map(n=>set[n%set.length]).join('')).join('-');
}
async function saveLogin(email,name,button) {
  const password=newPassword();
  if(button)button.disabled=true;
  try {
    await loginApi({action:'save',email,name,password});
    modal('Login ready',`<div class="stack"><p>Send this to them now. The password won’t be shown again.</p>
      <pre class="hint wrap">${esc('Lead desk: '+location.origin+'\nEmail: '+email+'\nPassword: '+password)}</pre></div>`);
    loadLogins();
  } finally {if(button)button.disabled=false;}
}
document.addEventListener('pointerdown',e=>{if(floating&&!floating.el.contains(e.target)&&!e.target.closest('[data-action=float],.date-label')) closeFloat();});
document.addEventListener('keydown',e=>{if(floating&&e.key==='Escape') {e.preventDefault();closeFloat(true);}});
document.addEventListener('scroll',e=>{if(floating&&!floating.el.contains(e.target)) closeFloat();},true);
window.addEventListener('resize',()=>closeFloat());
// The read-only enquiry closes with a click outside it too.
dialog.addEventListener('click',e=>{if(e.target===dialog&&dialog.querySelector('[data-dismiss]')) dialog.close();});
let previewAnchor;
function hideLeadPreview() {
  if(!previewAnchor)return;
  previewAnchor.removeAttribute('aria-describedby');
  $('#lead-preview')?.remove();
  previewAnchor=null;
}
function showLeadPreview(anchor) {
  if(!anchor||anchor===previewAnchor)return;
  const x=lookup(anchor.dataset.id);
  if(!x)return;
  hideLeadPreview();
  const tooltip=document.createElement('div');
  tooltip.id='lead-preview';
  tooltip.className='lead-preview';
  tooltip.setAttribute('role','tooltip');
  tooltip.innerHTML=`<strong>${esc(customer(x))} · ${esc(x.source.postcode)}</strong>
    ${x.source.issue?`<p class="wrap">${esc(x.source.issue)}</p>`:''}
    <p class="wrap"><b>Working notes</b><br>${esc(x.work.notes||'No notes yet')}</p>`;
  (dialog.contains(anchor)?dialog:document.body).append(tooltip);
  const rect=anchor.getBoundingClientRect(), tip=tooltip.getBoundingClientRect(), gap=8;
  tooltip.style.left=Math.max(gap,Math.min(rect.left,window.innerWidth-tip.width-gap))+'px';
  tooltip.style.top=(rect.bottom+tip.height+gap<=window.innerHeight?rect.bottom+gap:
    Math.max(gap,rect.top-tip.height-gap))+'px';
  anchor.setAttribute('aria-describedby',tooltip.id);
  previewAnchor=anchor;
}
document.addEventListener('pointerover',e=>showLeadPreview(e.target.closest('[data-preview]')));
document.addEventListener('pointerout',e=>{
  if(previewAnchor?.contains(e.target)&&!previewAnchor.contains(e.relatedTarget)) hideLeadPreview();
});
document.addEventListener('focusin',e=>showLeadPreview(e.target.closest('[data-preview]')));
document.addEventListener('focusout',e=>{if(previewAnchor===e.target) hideLeadPreview();});
document.addEventListener('keydown',e=>{if(e.key==='Escape') hideLeadPreview();});
document.addEventListener('scroll',hideLeadPreview,true);
let lastMinute='';
setInterval(()=>{
  const {date,time}=M.london();
  if(!me||date+time===lastMinute)return;
  lastMinute=date+time;
  if(!dialog.open&&!document.activeElement?.matches('input,textarea,select')&&['Dashboard','Reports','Follow-up','Called','New','Scotland'].includes(page)) render();
},15000);
// Signing in, then the first load.
const show = id => ['login','password','noaccess','app'].forEach(v=>$('#'+v).hidden=v!==id);
async function boot() {
  const {data:{session}}=await sb.auth.getSession();
  if(!session) {show('login');return;}
  const {data,error}=await sb.from('staff').select('email,name,role').maybeSingle();
  if(error||!data) {
    if(error)console.error(error);
    $('#noaccess-message').textContent=error?'The lead desk couldn’t check your login. Check your connection and refresh the page.':'This login doesn’t have access to the lead desk. Ask an admin to add you.';
    show('noaccess');return;
  }
  me={...data,name:data.name||data.email};
  M.setActor(me.name);
  store=Store.make(sb);
  await store.pull();
  state=store.state();
  $('#who').textContent=me.name;
  if(!seenAt()) localStorage.setItem('lead-desk-seen',new Date().toISOString());
  show('app');
  render();
  sb.channel('revision').on('postgres_changes',{event:'UPDATE',schema:'public',table:'revision'},sync).subscribe();
  setInterval(sync,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
}
$('#login-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target, message=$('#login-message'), send=f.querySelector('[type=submit]');
  send.disabled=true;message.textContent='';
  const {error}=await sb.auth.signInWithPassword({email:f.email.value.trim(),password:f.password.value});
  send.disabled=false;
  if(error) {message.textContent=/invalid login/i.test(error.message)?'That email and password don’t match.':'Couldn’t sign in: '+error.message;return;}
  await start();
});
$('#password-link').addEventListener('click',async e=>{
  const box=$('#login-form [name=email]'), message=$('#login-message');
  if(!box.value.trim()||!box.reportValidity()) {message.textContent='Type your email first.';box.focus();return;}
  e.target.disabled=true;message.textContent='';
  const {error}=await sb.auth.resetPasswordForEmail(box.value.trim(),{redirectTo:location.origin+'/'});
  e.target.disabled=false;
  message.textContent=error?'Couldn’t send the email: '+error.message:'If that email has a login, a link is on its way. Open it on this device.';
});
$('#password-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.target, message=$('#password-message'), send=f.querySelector('[type=submit]');
  send.disabled=true;message.textContent='';
  const {error}=await sb.auth.updateUser({password:f.password.value});
  send.disabled=false;
  if(error) {message.textContent='Couldn’t save that password: '+error.message;return;}
  f.reset();
  await start();
});
async function start() {
  try {await boot();}
  catch(err) {console.error(err);$('#noaccess-message').textContent='The lead desk couldn’t load. Check your connection and refresh the page.';show('noaccess');}
}
(async()=>{
  // An emailed link (invite or new password) lands here with its details after the #.
  const link=new URLSearchParams(location.hash.slice(1));
  try {
    const config=await (await fetch('/api/config')).json();
    sb=supabase.createClient(config.supabaseUrl,config.supabaseKey);
  } catch(err) {console.error(err);$('#noaccess-message').textContent='The lead desk couldn’t load. Refresh the page to try again.';show('noaccess');return;}
  if(['invite','recovery'].includes(link.get('type'))&&(await sb.auth.getSession()).data.session) {show('password');return;}
  await start();
  if(link.get('error')) {
    history.replaceState(null,'',location.pathname);
    $('#login-message').textContent='That link has expired or was already used. Ask for a new one below.';
  }
})();
