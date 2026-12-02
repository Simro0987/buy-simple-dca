import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders } from '../_shared/cron-auth.ts';

type SentinelSeverity = 'OK' | 'WARNING' | 'CRITICAL';

interface ProtocolAlertRecord {
  checked_at: string;
  protocol_key: string;
  protocol_label: string;
  tvl_usd: number | null;
  tvl_change_24h_pct: number | null;
  peg_price_usd: number | null;
  peg_deviation_pct: number | null;
  severity: SentinelSeverity;
  message: string;
}

async function fetchWithTimeout(url: string, timeoutMs = 4000): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'BTC-Cycle-Advisor-Sentinel/1.0', Accept: 'application/json' },
    });
    return res.ok ? res : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLlamaTvl(slug: string): Promise<number | null> {
  const res = await fetchWithTimeout(`https://api.llama.fi/tvl/${encodeURIComponent(slug)}`, 4000);
  if (!res) return null;
  try {
    const text = (await res.text()).trim();
    const val = Number(text);
    return Number.isFinite(val) && val > 0 ? val : null;
  } catch {
    return null;
  }
}

async function fetchLlamaCoins(coins: string[]): Promise<Record<string, number>> {
  const res = await fetchWithTimeout(
    `https://coins.llama.fi/prices/current/${coins.join(',')}`,
    4000,
  );
  if (!res) return {};
  try {
    const data = (await res.json()) as { coins?: Record<string, { price?: number }> };
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(data?.coins ?? {})) {
      if (typeof v?.price === 'number' && Number.isFinite(v.price) && v.price > 0) {
        out[k] = v.price;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function evaluateTvl(
  protocolKey: string,
  protocolLabel: string,
  currentTvl: number | null,
  prevTvl: number | null,
  checkedAt: string,
): ProtocolAlertRecord {
  if (currentTvl === null) {
    return {
      checked_at: checkedAt,
      protocol_key: protocolKey,
      protocol_label: protocolLabel,
      tvl_usd: null,
      tvl_change_24h_pct: null,
      peg_price_usd: null,
      peg_deviation_pct: null,
      severity: 'WARNING',
      message: 'Sentinel nedostupný — overiť TVL ručne',
    };
  }

  const changePct =
    prevTvl && prevTvl > 0
      ? Number((((currentTvl - prevTvl) / prevTvl) * 100).toFixed(2))
      : null;

  let severity: SentinelSeverity = 'OK';
  let message = changePct === null ? 'TVL v norme (zachytená východisková snímka)' : 'TVL v norme';

  if (changePct !== null && changePct < -20) {
    severity = 'CRITICAL';
    message = 'EXPLOIT SENTINEL: prudký 24h odliv TVL — okamžite preveriť výber!';
  } else if (changePct !== null && changePct < -10) {
    severity = 'WARNING';
    message = 'Pozor: zvýšený 24h pokles TVL protokolu';
  }

  return {
    checked_at: checkedAt,
    protocol_key: protocolKey,
    protocol_label: protocolLabel,
    tvl_usd: Number(currentTvl.toFixed(2)),
    tvl_change_24h_pct: changePct,
    peg_price_usd: null,
    peg_deviation_pct: null,
    severity,
    message,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const checkedAt = new Date().toISOString();
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const admin = supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null;

    // Load previous ~24h snapshot for delta comparison
    const prevByKey: Record<string, { tvl_usd: number | null; peg_price_usd: number | null }> = {};
    if (admin) {
      try {
        const cutoff = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
        const { data } = await admin
          .from('protocol_alerts')
          .select('protocol_key, tvl_usd, peg_price_usd, checked_at')
          .gte('checked_at', cutoff)
          .order('checked_at', { ascending: false })
          .limit(60);
        if (Array.isArray(data)) {
          for (const row of data) {
            const key = String(row.protocol_key);
            if (!prevByKey[key]) {
              prevByKey[key] = {
                tvl_usd: typeof row.tvl_usd === 'number' ? row.tvl_usd : null,
                peg_price_usd: typeof row.peg_price_usd === 'number' ? row.peg_price_usd : null,
              };
            }
          }
        }
      } catch {
        // non-fatal
      }
    }

    const ARB_WBTC = 'arbitrum:0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f';
    const ETH_SUSDS = 'ethereum:0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD';
    const CG_BTC = 'coingecko:bitcoin';

    // Parallel lightweight DefiLlama checks (4s strict timeout each)
    const [aaveTvl, lidoTvl, skyTvl, pendleTvl, hypeTvl, prices] = await Promise.all([
      fetchLlamaTvl('aave-v3'),
      fetchLlamaTvl('lido'),
      fetchLlamaTvl('sky-lending').then((v) => v ?? fetchLlamaTvl('makerdao')),
      fetchLlamaTvl('pendle'),
      fetchLlamaTvl('hyperliquid-bridge').then((v) => v ?? fetchLlamaTvl('hyperliquid')),
      fetchLlamaCoins([ARB_WBTC, ETH_SUSDS, CG_BTC]),
    ]);

    const aaveAlert = evaluateTvl('aave-v3', 'Aave V3', aaveTvl, prevByKey['aave-v3']?.tvl_usd ?? null, checkedAt);
    const lidoAlert = evaluateTvl('lido', 'Lido', lidoTvl, prevByKey['lido']?.tvl_usd ?? null, checkedAt);
    const pendleAlert = evaluateTvl('pendle', 'Pendle', pendleTvl, prevByKey['pendle']?.tvl_usd ?? null, checkedAt);
    const hypeAlert = evaluateTvl('hyperliquid', 'Hyperliquid', hypeTvl, prevByKey['hyperliquid']?.tvl_usd ?? null, checkedAt);

    // Sky / sUSDS: combine TVL + peg check
    const skyTvlAlert = evaluateTvl('sky-susds', 'Sky / sUSDS', skyTvl, prevByKey['sky-susds']?.tvl_usd ?? null, checkedAt);
    const susdsPrice = prices[ETH_SUSDS] ?? null;
    const prevSusds = prevByKey['sky-susds']?.peg_price_usd ?? null;
    let susdsSev: SentinelSeverity = 'OK';
    let susdsMsg = 'sUSDS krytie a kurz v norme';
    const susdsDrop = susdsPrice && prevSusds && prevSusds > 0
      ? Number((((susdsPrice - prevSusds) / prevSusds) * 100).toFixed(3))
      : null;

    if (susdsPrice === null) {
      susdsSev = 'WARNING';
      susdsMsg = 'Chýba cena sUSDS — overiť ručne';
    } else if (susdsPrice < 0.985 || (susdsDrop !== null && susdsDrop < -1.5)) {
      susdsSev = 'CRITICAL';
      susdsMsg = 'DEPEG ALERT: sUSDS klesol pod $0,985 alebo stratil >1,5 % za 24h!';
    } else if (susdsPrice < 0.995 || (susdsDrop !== null && susdsDrop < -0.75)) {
      susdsSev = 'WARNING';
      susdsMsg = 'Mierny pokles kurzu sUSDS — sledovať';
    }

    const sevRank: Record<SentinelSeverity, number> = { OK: 0, WARNING: 1, CRITICAL: 2 };
    const skyCombinedSeverity: SentinelSeverity =
      sevRank[susdsSev] >= sevRank[skyTvlAlert.severity] ? susdsSev : skyTvlAlert.severity;
    const skyAlert: ProtocolAlertRecord = {
      checked_at: checkedAt,
      protocol_key: 'sky-susds',
      protocol_label: 'Sky / sUSDS',
      tvl_usd: skyTvlAlert.tvl_usd,
      tvl_change_24h_pct: skyTvlAlert.tvl_change_24h_pct,
      peg_price_usd: susdsPrice !== null ? Number(susdsPrice.toFixed(4)) : null,
      peg_deviation_pct: susdsDrop,
      severity: skyCombinedSeverity,
      message: skyCombinedSeverity === 'OK'
        ? 'Sky TVL aj kurz sUSDS v norme'
        : sevRank[susdsSev] >= sevRank[skyTvlAlert.severity]
          ? susdsMsg
          : skyTvlAlert.message,
    };

    // WBTC Peg check
    const wbtcPrice = prices[ARB_WBTC] ?? null;
    const btcPrice = prices[CG_BTC] ?? null;
    let wbtcAlert: ProtocolAlertRecord;
    if (wbtcPrice === null || btcPrice === null) {
      wbtcAlert = {
        checked_at: checkedAt,
        protocol_key: 'wbtc-peg',
        protocol_label: 'WBTC Peg',
        tvl_usd: null,
        tvl_change_24h_pct: null,
        peg_price_usd: wbtcPrice,
        peg_deviation_pct: null,
        severity: 'WARNING',
        message: 'Chýbajú dáta pre kontrolu WBTC pegu — overiť ručne',
      };
    } else {
      const devPct = Number((((wbtcPrice - btcPrice) / btcPrice) * 100).toFixed(3));
      const absDev = Math.abs(devPct);
      const severity: SentinelSeverity = absDev > 1.5 ? 'CRITICAL' : absDev > 0.75 ? 'WARNING' : 'OK';
      const message =
        severity === 'CRITICAL'
          ? 'DEPEG ALERT: WBTC sa odchýlil od spot BTC o viac než 1,5 %!'
          : severity === 'WARNING'
            ? 'Zvýšená odchýlka WBTC voči spot BTC'
            : 'WBTC peg v norme';
      wbtcAlert = {
        checked_at: checkedAt,
        protocol_key: 'wbtc-peg',
        protocol_label: 'WBTC Peg',
        tvl_usd: null,
        tvl_change_24h_pct: null,
        peg_price_usd: Number(wbtcPrice.toFixed(2)),
        peg_deviation_pct: devPct,
        severity,
        message,
      };
    }

    const alerts: ProtocolAlertRecord[] = [
      aaveAlert,
      lidoAlert,
      skyAlert,
      pendleAlert,
      hypeAlert,
      wbtcAlert,
    ];

    if (admin) {
      try {
        await admin.from('protocol_alerts').insert(alerts);
      } catch {
        // Non-fatal if migration not yet pushed
      }
    }

    const overallSeverity: SentinelSeverity = alerts.some((a) => a.severity === 'CRITICAL')
      ? 'CRITICAL'
      : alerts.some((a) => a.severity === 'WARNING')
        ? 'WARNING'
        : 'OK';

    return new Response(
      JSON.stringify({
        checked_at: checkedAt,
        overall_severity: overallSeverity,
        alerts,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Chyba Exploit Sentinelu',
        overall_severity: 'WARNING',
        alerts: [],
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
