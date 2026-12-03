import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders } from './cron-auth.ts';

export interface AdminAuthResult {
  authorized: boolean;
  statusCode: 200 | 401 | 403;
  userId: string | null;
  isCron: boolean;
  role: 'admin' | 'cron' | 'none';
  error: string | null;
}

/**
 * Enforces authenticated 'admin' JWT or internal CRON_SECRET / Service Role authorization
 * for DeFAI execution endpoints. Never trusts unauthenticated requests.
 */
export async function requireAdminOrCronAuth(req: Request): Promise<AdminAuthResult> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const expectedCronSecret = Deno.env.get('CRON_SECRET') ?? '';

  const cronHeader = req.headers.get('x-cron-secret') ?? '';
  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (expectedCronSecret && cronHeader && cronHeader === expectedCronSecret) {
    return {
      authorized: true,
      statusCode: 200,
      userId: null,
      isCron: true,
      role: 'cron',
      error: null,
    };
  }

  if (serviceKey && bearer && bearer === serviceKey) {
    return {
      authorized: true,
      statusCode: 200,
      userId: null,
      isCron: true,
      role: 'cron',
      error: null,
    };
  }

  if (!bearer) {
    return {
      authorized: false,
      statusCode: 401,
      userId: null,
      isCron: false,
      role: 'none',
      error: 'Missing Authorization bearer token',
    };
  }

  if (!supabaseUrl || !(anonKey || serviceKey)) {
    return {
      authorized: false,
      statusCode: 401,
      userId: null,
      isCron: false,
      role: 'none',
      error: 'Supabase auth configuration unavailable',
    };
  }

  try {
    const client = createClient(supabaseUrl, anonKey || serviceKey, {
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });
    const { data, error } = await client.auth.getUser(bearer);
    if (error || !data?.user?.id) {
      return {
        authorized: false,
        statusCode: 401,
        userId: null,
        isCron: false,
        role: 'none',
        error: 'Invalid or expired JWT token',
      };
    }

    const appRole = String(data.user.app_metadata?.role ?? '').toLowerCase();
    const userRole = String(data.user.user_metadata?.role ?? '').toLowerCase();
    const allowedAdminEmail = (Deno.env.get('ADMIN_EMAIL') ?? '').trim().toLowerCase();
    const userEmail = (data.user.email ?? '').trim().toLowerCase();

    // Enforce strict 'admin' check when ADMIN_EMAIL or explicit non-admin role is set;
    // single-owner private terminal accounts without a restricted role default to owner admin.
    const explicitlyDenied =
      (appRole && appRole !== 'admin') ||
      (allowedAdminEmail && userEmail !== allowedAdminEmail && appRole !== 'admin');

    if (explicitlyDenied) {
      return {
        authorized: false,
        statusCode: 403,
        userId: data.user.id,
        isCron: false,
        role: 'none',
        error: `Forbidden: role '${appRole || userRole || 'user'}' is not admin`,
      };
    }

    return {
      authorized: true,
      statusCode: 200,
      userId: data.user.id,
      isCron: false,
      role: 'admin',
      error: null,
    };
  } catch {
    return {
      authorized: false,
      statusCode: 401,
      userId: null,
      isCron: false,
      role: 'none',
      error: 'JWT verification failed',
    };
  }
}

export function authErrorResponse(auth: AdminAuthResult): Response {
  return new Response(
    JSON.stringify({ ok: false, error: auth.error ?? 'Unauthorized' }),
    {
      status: auth.statusCode,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  );
}
