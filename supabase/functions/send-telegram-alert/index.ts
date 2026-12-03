import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders, resolveAuthContext } from '../_shared/cron-auth.ts';
import { loadDecryptedUserSecrets } from '../_shared/crypto-vault.ts';

interface AlertCandidate {
  alertKey: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  message: string;
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => `HTTP ${res.status}`);
      return { ok: false, error: errText.slice(0, 240) };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Telegram network error' };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    let mode: 'TEST' | 'EVALUATE_AND_SEND' = 'EVALUATE_AND_SEND';
    if (req.method === 'POST') {
      try {
        const body = await req.json();
        if (body?.mode === 'TEST') mode = 'TEST';
      } catch {
        // default mode
      }
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const admin = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null;

    // Prefer user's encrypted Vault Telegram credentials when invoked by authenticated user
    let botToken = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
    let chatId = Deno.env.get('TELEGRAM_CHAT_ID') ?? '';
    if (admin) {
      const auth = await resolveAuthContext(req);
      if (auth.isAuthorized && auth.userId) {
        const userSecrets = await loadDecryptedUserSecrets(admin, auth.userId);
        if (userSecrets.TELEGRAM_BOT_TOKEN && userSecrets.TELEGRAM_CHAT_ID) {
          botToken = userSecrets.TELEGRAM_BOT_TOKEN;
          chatId = userSecrets.TELEGRAM_CHAT_ID;
        }
      }
    }

    if (!botToken || !chatId) {
      return new Response(
        JSON.stringify({
          configured: false,
          status: 'NOT_CONFIGURED',
          message_sk:
            'Telegram nie je nakonfigurovaný — ulož TELEGRAM_BOT_TOKEN a TELEGRAM_CHAT_ID v Nastaveniach -> Bezpečnosť & API kľúče (alebo Supabase Secrets).',
          sent_count: 0,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    if (mode === 'TEST') {
      const testText =
        'BTC Accumulation & Cycle Advisor — Testovacie hlásenie úspešné. Denné bezpečnostné upozornenia sú aktívne.';
      const result = await sendTelegramMessage(botToken, chatId, testText);
      if (admin) {
        try {
          await admin.from('alert_notifications_log').insert({
            alert_key: 'TELEGRAM_TEST',
            severity: 'INFO',
            message: testText,
            delivery_status: result.ok ? 'SENT' : 'FAILED',
          });
        } catch {
          // non-fatal
        }
      }
      return new Response(
        JSON.stringify({
          configured: true,
          status: result.ok ? 'SENT' : 'FAILED',
          message_sk: result.ok
            ? 'Testovacia správa bola úspešne odoslaná na Telegram.'
            : `Odoslanie na Telegram zlyhalo: ${result.error ?? 'neznáma chyba'}`,
          sent_count: result.ok ? 1 : 0,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    // EVALUATE_AND_SEND mode
    const candidates: AlertCandidate[] = [];
    const nowMs = Date.now();
    const cutoff24h = new Date(nowMs - 24 * 3600 * 1000).toISOString();

    let recentLogs: Array<{ alert_key: string; sent_at: string; delivery_status: string }> = [];

    if (admin) {
      const [marketRes, sentinelRes, limitsRes, stateRes, logsRes] = await Promise.all([
        admin.from('market_cache').select('*').eq('id', 'latest').maybeSingle(),
        admin.from('protocol_alerts').select('*').order('checked_at', { ascending: false }).limit(12),
        admin.from('limit_orders').select('id, status, expires_at').eq('status', 'OPEN'),
        admin.from('system_state').select('*').eq('id', 1).maybeSingle(),
        admin
          .from('alert_notifications_log')
          .select('alert_key, sent_at, delivery_status')
          .gte('sent_at', cutoff24h),
      ]);

      recentLogs = (logsRes.data ?? []) as Array<{
        alert_key: string;
        sent_at: string;
        delivery_status: string;
      }>;

      // 1. CRITICAL sentinel alerts (latest per protocol_key)
      const latestByProto = new Map<string, { protocol_key: string; protocol_label: string; severity: string; message: string }>();
      for (const row of sentinelRes.data ?? []) {
        if (!latestByProto.has(row.protocol_key)) {
          latestByProto.set(row.protocol_key, row);
        }
      }
      for (const alert of latestByProto.values()) {
        if (alert.severity === 'CRITICAL') {
          candidates.push({
            alertKey: `CRITICAL:${alert.protocol_key}`,
            severity: 'CRITICAL',
            message: `CRITICAL [${alert.protocol_label}]: ${alert.message}`,
          });
        }
      }

      // 2. High Aave Borrow APY (> 10%)
      const apy = Number(marketRes.data?.aave_usdc_borrow_apy ?? NaN);
      if (Number.isFinite(apy) && apy > 10.0) {
        candidates.push({
          alertKey: 'HIGH_AAVE_APY',
          severity: 'WARNING',
          message: `VYSOKÝ ÚROK AAVE: ${apy.toFixed(2).replace('.', ',')} % — skontroluj stiahnutie páky na 1,0×`,
        });
      }

      // 3. Expired OPEN 7D limit orders
      const expiredCount = (limitsRes.data ?? []).filter(
        (l) => new Date(l.expires_at).getTime() <= nowMs,
      ).length;
      if (expiredCount > 0) {
        candidates.push({
          alertKey: 'EXPIRED_LIMITS',
          severity: 'INFO',
          message: `Expirované 7D limity: ${expiredCount} ks — vráť USD do Hotovostnej rezervy`,
        });
      }

      // 5 & 6. SKIM & LOCK and Solana Batch Bridge
      const st = stateRes.data;
      const btcPx = Number(marketRes.data?.btc_price_usd ?? 0);
      if (st && btcPx > 0) {
        const coldBtc = Number(st.cold_storage_btc ?? 0);
        const colWbtc = Number(st.defi_collateral_wbtc ?? 0);
        const debtUsdc = Number(st.defi_debt_usdc ?? 0);
        const netAaveBtc = Math.max(0, colWbtc - debtUsdc / btcPx);
        const netCore = coldBtc + netAaveBtc;
        if (netCore > 0 && (netAaveBtc / netCore) * 100 > 38) {
          candidates.push({
            alertKey: 'SKIM_LOCK',
            severity: 'WARNING',
            message: 'SKIM & LOCK: ARB WBTC presiahol 38 % Core BTC — presuň prebytok do Cold Storage',
          });
        }
        const pendingSol = Number(st.pending_solana_bridge_usd ?? 0);
        if (pendingSol >= 500) {
          candidates.push({
            alertKey: 'SOLANA_BRIDGE_READY',
            severity: 'INFO',
            message: `Pripravený dávkový bridge na Solanu: $${Math.round(pendingSol)} — nakúp GLDx/SPYx/BRK.Bx počas hodín NYSE`,
          });
        }
      }
    }

    // Deduplicate: 6h for CRITICAL, 24h for INFO/WARNING
    const toSend = candidates.filter((c) => {
      const windowMs = c.severity === 'CRITICAL' ? 6 * 3600 * 1000 : 24 * 3600 * 1000;
      return !recentLogs.some((log) => {
        if (log.alert_key !== c.alertKey || log.delivery_status !== 'SENT') return false;
        const ts = new Date(log.sent_at).getTime();
        return Number.isFinite(ts) && nowMs - ts < windowMs;
      });
    });

    let sentCount = 0;
    for (const item of toSend) {
      const res = await sendTelegramMessage(botToken, chatId, `[BTC Advisor] ${item.message}`);
      if (res.ok) sentCount++;
      if (admin) {
        try {
          await admin.from('alert_notifications_log').insert({
            alert_key: item.alertKey,
            severity: item.severity,
            message: item.message,
            delivery_status: res.ok ? 'SENT' : 'FAILED',
          });
        } catch {
          // non-fatal
        }
      }
    }

    return new Response(
      JSON.stringify({
        configured: true,
        status: 'OK',
        evaluated_count: candidates.length,
        sent_count: sentCount,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        configured: false,
        status: 'ERROR',
        error: err instanceof Error ? err.message : 'Chyba Telegram notifikácií',
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
