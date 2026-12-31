'use strict';
// Keeps this browser's copy of the leads in step with the shared database.
// Each lead, rep, booker, rota day, time block and spend entry is one row. A save only goes through if nobody else has
// saved since this copy was fetched; otherwise the caller fetches the newer rows and tries again.
const Store = (() => {
  const kinds = ['lead','rep','booker','rota','block','spend'];
  const spendId = e => Model.spendKey(e);
  function toRows(s) {
    const rows = new Map();
    const put = (kind, id, data) => rows.set(kind + '/' + id, {kind, id, data});
    s.items.forEach(x => put('lead', x.id, x));
    s.reps.forEach(p => put('rep', p.id, p));
    s.bookers.forEach(p => put('booker', p.id, p));
    s.rota.forEach(r => put('rota', r.rep + '|' + r.date, r));
    s.blocks.forEach(b => put('block', b.id, b));
    s.adSpend.forEach(e => put('spend', spendId(e), e));
    return rows;
  }
  function make(sb) {
    const rows = new Map();          // key -> {kind,id,data,seq}
    let rev = 0;
    function state() {
      const of = kind => [...rows.values()].filter(r => r.kind === kind).sort((a, b) => a.seq - b.seq).map(r => r.data);
      return {version:1, items:of('lead'), reps:of('rep'), bookers:of('booker'), rota:of('rota'), blocks:of('block'), adSpend:of('spend'),
        persona:'main', mute:false, automatic:false, alerts:[], serial:100};
    }
    async function pull() {
      const {data, error} = await sb.rpc('pull_records', {p_since: rev});
      if (error) throw error;
      if (!data) throw Object.assign(Error('This login does not have access.'), {noAccess:true});
      for (const r of data.rows) {
        const key = r.kind + '/' + r.id;
        if (r.deleted) rows.delete(key); else rows.set(key, r);
      }
      const changed = data.rev !== rev;
      rev = data.rev;
      return changed;
    }
    function diff(next) {
      const wanted = toRows(next), out = [];
      for (const [key, r] of wanted) {
        const old = rows.get(key);
        if (!old || JSON.stringify(old.data) !== JSON.stringify(r.data)) out.push(r);
      }
      for (const [key, r] of rows) if (kinds.includes(r.kind) && !wanted.has(key)) out.push({kind:r.kind, id:r.id, data:null});
      return out;
    }
    // Returns false when somebody else saved first.
    async function save(next) {
      const changes = diff(next);
      if (!changes.length) return true;
      const {data, error} = await sb.rpc('save_records', {p_rev: rev, p_changes: changes});
      if (error) throw error;
      if (!data.ok) return false;
      await pull();
      return true;
    }
    return {state, pull, save, diff, rev: () => rev};
  }
  return {make, toRows};
})();
if (typeof module !== 'undefined') module.exports = Store;
