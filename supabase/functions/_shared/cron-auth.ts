import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

export interface AuthContext {
  userId: string | null;
  isCron: boolean;
  isAuthorized: boolean;
}

/**
 * Validates either an authenticated Supabase user JWT OR an internal cron secret / service role bearer.
 */
export async function resolveAuthContext(req: Request): Promise<AuthContext> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const expectedCronSecret = Deno.env.get('CRON_SECRET') ?? '';

  const cronHeader = req.headers.get('x-cron-secret') ?? '';
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (expectedCronSecret && cronHeader && cronHeader === expectedCronSecret) {
    return { userId: null, isCron: true, isAuthorized: true };
  }
  if (serviceKey && bearer && bearer === serviceKey) {
    return { userId: null, isCron: true, isAuthorized: true };
  }

  if (supabaseUrl && bearer && (anonKey || serviceKey)) {
    try {
      const client = createClient(supabaseUrl, anonKey || serviceKey, {
        global: { headers: { Authorization: `Bearer ${bearer}` } },
      });
      const { data, error } = await client.auth.getUser(bearer);
      if (!error && data?.user?.id) {
        return { userId: data.user.id, isCron: false, isAuthorized: true };
      }
    } catch {
      // fall through
    }
  }

  return { userId: null, isCron: false, isAuthorized: false };
}
