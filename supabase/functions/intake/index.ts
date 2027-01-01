// Receives leads from the Google Sheet's script. Deployed with verify_jwt off because it checks its own key.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { mapRows } from './map.mjs';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
// SHA-256 of the key held by the sheet script. Safe to publish: the key is random and cannot be worked back from it.
const KEY_FINGERPRINT = '25ee74a56b20fc9a424e10735d2e972570690d5758a9a32ed7354d23f96bc277';
const fingerprint = async (v: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))].map((b) => b.toString(16).padStart(2, '0')).join('');

Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405, { error: 'bad_request' });
  if (!KEY_FINGERPRINT || await fingerprint(req.headers.get('x-intake-key') || '') !== KEY_FINGERPRINT) return reply(401, { error: 'bad_key' });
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
