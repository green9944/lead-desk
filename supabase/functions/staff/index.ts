// Lets an admin list, add, reset and remove logins. Deployed with verify_jwt off because it checks the caller itself.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'bad_request' });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
    if (!who.user?.email) return reply(401, { error: 'not_signed_in' });
    const { data: list, error: listErr } = await admin.from('staff').select('email,name,role').order('name');
    if (listErr) throw listErr;
    const roleOf = (email: string) => list.find((r) => r.email === email)?.role;
    if (roleOf(who.user.email.toLowerCase()) !== 'admin') return reply(403, { error: 'not_allowed' });

    const body = await req.json().catch(() => ({}));
    if (body.action === 'list') return reply(200, { staff: list });

    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400, { error: 'bad_email' });
    // an admin's login can never be changed or removed from here
    if (roleOf(email) === 'admin') return reply(409, { error: 'is_admin' });

    const findUser = async () => {
      for (let page = 1; ; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        const hit = data.users.find((u) => u.email?.toLowerCase() === email);
        if (hit || data.users.length < 200) return hit;
      }
    };
    if (body.action === 'save') {
      const password = String(body.password || ''), name = String(body.name || '').trim().slice(0, 50);
      if (password.length < 10) return reply(400, { error: 'bad_password' });
      if (!roleOf(email) && !name) return reply(400, { error: 'bad_name' });
      const user = await findUser();
      const { error } = user
        ? await admin.auth.admin.updateUserById(user.id, { password, email_confirm: true })
        : await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      if (!roleOf(email)) {
        const { error: addErr } = await admin.from('staff').insert({ email, name });
        if (addErr) throw addErr;
      }
      return reply(200, { ok: true });
    }
    if (body.action === 'remove') {
      if (roleOf(email) !== 'staff') return reply(404, { error: 'not_found' });
      // off the list first: that alone cuts access straight away
      const { error } = await admin.from('staff').delete().eq('email', email).eq('role', 'staff');
      if (error) throw error;
      const user = await findUser();
      if (user) { const { error: delErr } = await admin.auth.admin.deleteUser(user.id); if (delErr) console.error(delErr); }
      return reply(200, { ok: true });
    }
    return reply(400, { error: 'bad_request' });
  } catch (e) {
    console.error(e);
    return reply(500, { error: 'failed' });
  }
});
