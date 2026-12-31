// Receives leads from the Google Sheet's script. Deployed with verify_jwt off because it checks its own key.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { mapRows } from './map.mjs';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const hash = async (v: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'bad_request' });
  const want = Deno.env.get('INTAKE_KEY') || '';
  const [a, b] = await Promise.all([hash(want), hash(req.headers.get('x-intake-key') || '')]);
  let differs = want.length < 32 ? 1 : 0;
  a.forEach((v, i) => { differs |= v ^ b[i]; });
  if (differs) return reply(401, { error: 'bad_key' });
  try {
    const body = await req.json();
    if (!Array.isArray(body.rows) || body.rows.length > 300) return reply(400, { error: 'bad_rows' });
    const { records, skipped } = mapRows(body.rows);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data, error } = await sb.rpc('intake_records', { p_rows: records });
    if (error) throw error;
    return reply(200, { added: data, skipped });
  } catch (e) {
    console.error(e);
    return reply(500, { error: 'failed' });
  }
});
