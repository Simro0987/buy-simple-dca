import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { corsHeaders } from '../_shared/cron-auth.ts';
import { authErrorResponse, requireAdminOrCronAuth } from '../_shared/authGuard.ts';
import { decryptSecret } from '../_shared/crypto-vault.ts';

const SWAP_MIN_USD = 25;
const BRIDGE_MIN_USD = 150;
const HL_WITHDRAW_ALERT_USD = 150;
const BTC_COLD_SWEEP_MIN_USD = 500;
const MAX_SLIPPAGE_PCT = 0.5;
const NO_SELL_LOCK_S_BTC_THRESHOLD = 45;
const MAX_STALENESS_HOURS = 6;
const QUOTE_TIMEOUT_MS = 5000;

const ARB_TOKENS: Record<string, { address: string; decimals: number }> = {
  USDC: { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
  WBTC: { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  BTC: { address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', decimals: 8 },
  wstETH: { address: '0x5979D7b546E38E414F7E9822514be443A4800529', decimals: 18 },
  AAVE: { address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', decimals: 18 },
  LINK: { address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', decimals: 18 },
  PENDLE: { address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', decimals: 18 },
};

const SOL_MINTS: Record<string, { mint: string; decimals: number }> = {
  USDC: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  SOL: { mint: 'So11111111111111111111111111111111111111112', decimals: 9 },
  RENDER: { mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', decimals: 8 },
};

interface QuoteResult {
  venue: 'COW_SWAP' | 'JUPITER';
  symbol: string;
  sellUsd: number;
  estimatedBuyUnits: number | null;
  slippagePct: number | null;
  quoteStatus: 'OK' | 'UNAVAILABLE';
  note: string;
}

async function fetchCowSwapQuote(
  symbol: string,
  sellUsd: number,
  oraclePriceUsd: number,
  fromAddress: string,
): Promise<QuoteResult> {
  const token = ARB_TOKENS[symbol];
  if (!token || sellUsd <= 0 || oraclePriceUsd <= 0) {
    return {
      venue: 'COW_SWAP',
      symbol,
      sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      note: 'Neplatný token alebo cena oraclu',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);
  try {
    const sellAmountBeforeFee = String(Math.round(sellUsd * 1e6));
    const res = await fetch('https://api.cow.fi/arbitrum_one/api/v1/quote', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        sellToken: ARB_TOKENS.USDC.address,
        buyToken: token.address,
        from: /^0x[a-fA-F0-9]{40}$/.test(fromAddress)
          ? fromAddress
          : '0x000000000000000000000000000000000000dEaD',
        kind: 'sell',
        sellAmountBeforeFee,
      }),
    });
    if (!res.ok) {
      return {
        venue: 'COW_SWAP',
        symbol,
        sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        note: `CoW Swap HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { quote?: { buyAmount?: string; feeAmount?: string } };
    const buyRaw = Number(data?.quote?.buyAmount ?? 0);
    if (!Number.isFinite(buyRaw) || buyRaw <= 0) {
      return {
        venue: 'COW_SWAP',
        symbol,
        sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        note: 'CoW Swap prázdna odpoveď',
      };
    }
    const buyUnits = buyRaw / 10 ** token.decimals;
    const expectedUnits = sellUsd / oraclePriceUsd;
    const rawSlip = expectedUnits > 0 ? Math.max(0, ((expectedUnits - buyUnits) / expectedUnits) * 100) : 0;
    const slippagePct = Number(rawSlip.toFixed(3));
    return {
      venue: 'COW_SWAP',
      symbol,
      sellUsd,
      estimatedBuyUnits: Number(buyUnits.toFixed(6)),
      slippagePct,
      quoteStatus: 'OK',
      note: 'CoW Swap Arbitrum One MEV-protected quote',
    };
  } catch {
    return {
      venue: 'COW_SWAP',
      symbol,
      sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      note: 'CoW Swap timeout / sieť nedostupná',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJupiterQuote(symbol: string, sellUsd: number): Promise<QuoteResult> {
  const token = SOL_MINTS[symbol];
  if (!token || sellUsd <= 0) {
    return {
      venue: 'JUPITER',
      symbol,
      sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      note: 'Solana mint nie je nakonfigurovaný pre priamy quote',
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUOTE_TIMEOUT_MS);
  try {
    const amountRaw = Math.round(sellUsd * 1e6);
    const url =
      `https://quote-api.jup.ag/v6/quote?inputMint=${SOL_MINTS.USDC.mint}` +
      `&outputMint=${token.mint}&amount=${amountRaw}&slippageBps=50`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) {
      return {
        venue: 'JUPITER',
        symbol,
        sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        note: `Jupiter HTTP ${res.status}`,
      };
    }
    const data = (await res.json()) as { outAmount?: string; priceImpactPct?: string };
    const outRaw = Number(data?.outAmount ?? 0);
    if (!Number.isFinite(outRaw) || outRaw <= 0) {
      return {
        venue: 'JUPITER',
        symbol,
        sellUsd,
        estimatedBuyUnits: null,
        slippagePct: null,
        quoteStatus: 'UNAVAILABLE',
        note: 'Jupiter prázdna odpoveď',
      };
    }
    const buyUnits = outRaw / 10 ** token.decimals;
    const priceImpactPct = Math.abs(Number(data?.priceImpactPct ?? 0)) * 100;
    return {
      venue: 'JUPITER',
      symbol,
      sellUsd,
      estimatedBuyUnits: Number(buyUnits.toFixed(6)),
      slippagePct: Number(priceImpactPct.toFixed(3)),
      quoteStatus: 'OK',
      note: 'Jupiter Solana v6 quote (max 0.5 % slippage)',
    };
  } catch {
    return {
      venue: 'JUPITER',
      symbol,
      sellUsd,
      estimatedBuyUnits: null,
      slippagePct: null,
      quoteStatus: 'UNAVAILABLE',
      note: 'Jupiter timeout / sieť nedostupná',
    };
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const auth = await requireAdminOrCronAuth(req);
  if (!auth.authorized) {
    return authErrorResponse(auth);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Supabase service credentials unavailable' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const targetUserId = (auth.userId ?? String(body.userId ?? '')).trim();
  if (!targetUserId) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Missing target userId' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  const runId = `shadow-${Date.now()}`;
  const nowIso = new Date().toISOString();

  // 1. Load vault config & check Global Kill-Switch FIRST
  const { data: vaultConfig } = await admin
    .from('defai_vault_config')
    .select('*')
    .eq('user_id', targetUserId)
    .maybeSingle();

  const killSwitchActive = Boolean(vaultConfig?.kill_switch_active ?? body.killSwitchActive ?? false);
  const dailySpendCap = Number(vaultConfig?.daily_spend_cap_usdc ?? body.dailySpendCapUsdc ?? 500);
  const bridgeMinUsd = Number(vaultConfig?.bridge_min_usd ?? BRIDGE_MIN_USD);
  const swapMinUsd = Number(vaultConfig?.swap_min_usd ?? SWAP_MIN_USD);
  const hlWithdrawAlertUsd = Number(vaultConfig?.hl_withdraw_alert_usd ?? HL_WITHDRAW_ALERT_USD);
  const btcColdSweepMinUsd = Number(vaultConfig?.btc_cold_sweep_min_usd ?? BTC_COLD_SWEEP_MIN_USD);
  const maxSlippagePct = Number(vaultConfig?.max_slippage_bps ?? 50) / 100 || MAX_SLIPPAGE_PCT;

  const logs: Array<{
    user_id: string;
    run_id: string;
    agent_key: 'pokladnik' | 'exekutor' | 'zberac_ziskov';
    agent_name_sk: string;
    execution_mode: 'SHADOW_MODE';
    status: 'SIMULATED' | 'BLOCKED' | 'HALTED' | 'ALERT';
    status_sk: string;
    verdict_code: string;
    reason_sk: string;
    payload: Record<string, unknown>;
  }> = [];

  if (killSwitchActive) {
    for (const [agentKey, agentName] of [
      ['pokladnik', 'Pokladník'],
      ['exekutor', 'Exekútor'],
      ['zberac_ziskov', 'Zberač ziskov'],
    ] as const) {
      logs.push({
        user_id: targetUserId,
        run_id: runId,
        agent_key: agentKey,
        agent_name_sk: agentName,
        execution_mode: 'SHADOW_MODE',
        status: 'HALTED',
        status_sk: 'ZASTAVENÉ',
        verdict_code: 'HALTED_BY_KILL_SWITCH',
        reason_sk: 'Globálny Kill-Switch je aktívny — všetky 3 agenty boli okamžite zastavené bez simulácie.',
        payload: { killSwitchActive: true },
      });
    }

    await admin.from('defai_agent_logs').insert(logs);
    return new Response(
      JSON.stringify({
        ok: true,
        runId,
        executionMode: 'SHADOW_MODE',
        halted: true,
        verdict: 'HALTED_BY_KILL_SWITCH',
        logs,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }

  // 2. Pull BTC Advisor snapshot inputs (or request overrides)
  const weeklyBudgetUsd = Math.max(0, Number(body.weeklyBudgetUsd ?? 200));
  const sBtc = Number(body.sBtc ?? 25);
  const noSellLock = Boolean(body.noSellLock ?? sBtc < NO_SELL_LOCK_S_BTC_THRESHOLD);
  const sentinelCritical = Boolean(body.sentinelCritical ?? false);
  const macroShieldActive = Boolean(body.macroShieldActive ?? false);
  const marketUpdatedAt = typeof body.marketUpdatedAt === 'string' ? body.marketUpdatedAt : nowIso;
  const pendingSolanaBridgeUsd = Math.max(0, Number(body.pendingSolanaBridgeUsd ?? 0));
  const pendingColdBtcUsd = Math.max(0, Number(body.pendingColdBtcUsd ?? 0));
  const hyperliquidProfitUsd = Math.max(0, Number(body.hyperliquidProfitUsd ?? 0));
  const arbProfitUsd = Math.max(0, Number(body.arbProfitUsd ?? 0));
  const btcPriceUsd = Math.max(0, Number(body.btcPriceUsd ?? 0));
  const defiSaverWallet = String(body.defiSaverWallet ?? '');

  // Agent 1: Pokladník (Capital Router — Arbitrum One Hub)
  const effectiveBudget = Math.min(weeklyBudgetUsd, dailySpendCap);
  const arbDexBucketUsd = Number((effectiveBudget * 0.55).toFixed(2));
  const solanaBucketUsd = Number((effectiveBudget * 0.25).toFixed(2));
  const defiSaverWbtcBucketUsd = Number((effectiveBudget * 0.2).toFixed(2));
  const totalSolanaBridgeQueueUsd = Number((pendingSolanaBridgeUsd + solanaBucketUsd).toFixed(2));
  const bridgeReady = totalSolanaBridgeQueueUsd >= bridgeMinUsd;

  logs.push({
    user_id: targetUserId,
    run_id: runId,
    agent_key: 'pokladnik',
    agent_name_sk: 'Pokladník',
    execution_mode: 'SHADOW_MODE',
    status: effectiveBudget >= swapMinUsd ? 'SIMULATED' : 'BLOCKED',
    status_sk: effectiveBudget >= swapMinUsd ? 'SIMULOVANÉ' : 'BLOKOVANÉ',
    verdict_code: effectiveBudget >= swapMinUsd ? 'ROUTED_SHADOW_BUCKETS' : 'BELOW_SWAP_MIN_USD',
    reason_sk:
      effectiveBudget >= swapMinUsd
        ? `Rozpočítané $${effectiveBudget.toFixed(2)} (limit $${dailySpendCap}/deň): Arbitrum DEX $${arbDexBucketUsd}, DeFi Saver WBTC $${defiSaverWbtcBucketUsd}, Solana fronta $${totalSolanaBridgeQueueUsd} (${bridgeReady ? `pripravený bridge ≥ $${bridgeMinUsd}` : `čaká na $${bridgeMinUsd}`}).`
        : `Týždenný vklad $${effectiveBudget.toFixed(2)} je pod minimom $${swapMinUsd} pre intra-chain swap.`,
    payload: {
      effectiveBudget,
      dailySpendCap,
      arbDexBucketUsd,
      solanaBucketUsd,
      defiSaverWbtcBucketUsd,
      totalSolanaBridgeQueueUsd,
      bridgeMinUsd,
      bridgeReady,
    },
  });

  // Agent 2: Exekútor (CoW Swap Arbitrum One & Jupiter Solana — Shadow Mode live quotes)
  const stalenessHours = (Date.now() - new Date(marketUpdatedAt).getTime()) / 3600000;
  const isStale = Number.isFinite(stalenessHours) && stalenessHours > MAX_STALENESS_HOURS;
  const leverageMultiplier = macroShieldActive ? 0.5 : 1.0;

  if (sentinelCritical || isStale) {
    logs.push({
      user_id: targetUserId,
      run_id: runId,
      agent_key: 'exekutor',
      agent_name_sk: 'Exekútor',
      execution_mode: 'SHADOW_MODE',
      status: 'BLOCKED',
      status_sk: 'BLOKOVANÉ',
      verdict_code: sentinelCritical ? 'BLOCKED_BY_EXPLOIT_SENTINEL' : 'BLOCKED_BY_STALE_MARKET_DATA',
      reason_sk: sentinelCritical
        ? 'Exekúcia zablokovaná — Exploit Sentinel hlási KRITICKÝ protokolový alert.'
        : `Exekúcia zablokovaná — trhové dáta sú staršie než ${MAX_STALENESS_HOURS} hod (${stalenessHours.toFixed(1)} h).`,
      payload: { sentinelCritical, isStale, leverageMultiplier },
    });
  } else {
    const [cowWbtc, jupSol] = await Promise.all([
      btcPriceUsd > 0 && arbDexBucketUsd >= swapMinUsd
        ? fetchCowSwapQuote('WBTC', arbDexBucketUsd, btcPriceUsd, defiSaverWallet)
        : Promise.resolve(null),
      solanaBucketUsd >= swapMinUsd
        ? fetchJupiterQuote('SOL', solanaBucketUsd)
        : Promise.resolve(null),
    ]);

    const quotes = [cowWbtc, jupSol].filter((q): q is QuoteResult => q !== null);
    const slippageBreach = quotes.find(
      (q) => q.slippagePct !== null && q.slippagePct > maxSlippagePct,
    );

    logs.push({
      user_id: targetUserId,
      run_id: runId,
      agent_key: 'exekutor',
      agent_name_sk: 'Exekútor',
      execution_mode: 'SHADOW_MODE',
      status: slippageBreach ? 'BLOCKED' : 'SIMULATED',
      status_sk: slippageBreach ? 'BLOKOVANÉ' : 'SIMULOVANÉ',
      verdict_code: slippageBreach ? 'BLOCKED_BY_SLIPPAGE_GUARD' : 'SIMULATED_SHADOW_EXECUTION',
      reason_sk: slippageBreach
        ? `Príkaz pre ${slippageBreach.symbol} zamietnutý: živý slippage ${slippageBreach.slippagePct}% prekročil limit ${maxSlippagePct}%.`
        : `Shadow-Mode simulácia dokončená (${quotes.length} živých kotácií CoW Swap / Jupiter, max slippage ≤ ${maxSlippagePct} %, pákový multiplikátor ${leverageMultiplier}×). Žiadna on-chain transakcia nebola odoslaná.`,
      payload: { quotes, maxSlippagePct, leverageMultiplier, macroShieldActive },
    });
  }

  // Agent 3: Zberač ziskov (Vault & Cold Storage Sweeper — Hard NO_SELL_LOCK)
  const alertsSk: string[] = [];
  if (hyperliquidProfitUsd >= hlWithdrawAlertUsd) {
    alertsSk.push(
      `Hyperliquid zisk $${hyperliquidProfitUsd.toFixed(0)} ≥ $${hlWithdrawAlertUsd}: podpíš 1-click L1 výber USDC na Arbitrum (Trade-Only kľúč nemôže vyberať).`,
    );
  }
  if (pendingColdBtcUsd >= btcColdSweepMinUsd) {
    alertsSk.push(
      `BTC Cold Storage dávka $${pendingColdBtcUsd.toFixed(0)} ≥ $${btcColdSweepMinUsd}: pripravený čistý UTXO presun.`,
    );
  }

  if (noSellLock || sBtc < NO_SELL_LOCK_S_BTC_THRESHOLD) {
    logs.push({
      user_id: targetUserId,
      run_id: runId,
      agent_key: 'zberac_ziskov',
      agent_name_sk: 'Zberač ziskov',
      execution_mode: 'SHADOW_MODE',
      status: 'BLOCKED',
      status_sk: 'BLOKOVANÉ',
      verdict_code: 'BLOCKED_BY_NO_SELL_LOCK',
      reason_sk: `NO_SELL_LOCK aktívny (S_BTC ${sBtc.toFixed(1)} < ${NO_SELL_LOCK_S_BTC_THRESHOLD}): akýkoľvek predaj alebo odliv BTC je fyzicky zablokovaný.${alertsSk.length > 0 ? ' ' + alertsSk.join(' ') : ''}`,
      payload: { sBtc, noSellLock: true, alertsSk, arbProfitUsd, hyperliquidProfitUsd, pendingColdBtcUsd },
    });
  } else {
    logs.push({
      user_id: targetUserId,
      run_id: runId,
      agent_key: 'zberac_ziskov',
      agent_name_sk: 'Zberač ziskov',
      execution_mode: 'SHADOW_MODE',
      status: alertsSk.length > 0 ? 'ALERT' : 'SIMULATED',
      status_sk: alertsSk.length > 0 ? 'ALERT' : 'SIMULOVANÉ',
      verdict_code: alertsSk.length > 0 ? 'SWEEP_ALERT_READY' : 'VAULT_SWEEP_SIMULATED',
      reason_sk:
        alertsSk.length > 0
          ? alertsSk.join(' ')
          : `Zberač ziskov v SHADOW_MODE overil prahy ($${swapMinUsd} swap / $${bridgeMinUsd} bridge / $${btcColdSweepMinUsd} Cold BTC) bez okamžitého presunu.`,
      payload: { sBtc, noSellLock: false, alertsSk, arbProfitUsd, hyperliquidProfitUsd, pendingColdBtcUsd },
    });
  }

  await admin.from('defai_agent_logs').insert(logs);

  // Optional Slovak Shadow-Mode Telegram summary using encrypted user_secrets
  if (body.sendTelegramSummary === true) {
    try {
      const { data: secrets } = await admin
        .from('user_secrets')
        .select('secret_name, encrypted_value, iv')
        .eq('user_id', targetUserId)
        .in('secret_name', ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID']);

      const map = new Map<string, string>();
      for (const s of secrets ?? []) {
        map.set(s.secret_name, await decryptSecret(s.encrypted_value, s.iv));
      }
      const botToken = map.get('TELEGRAM_BOT_TOKEN');
      const chatId = map.get('TELEGRAM_CHAT_ID');
      if (botToken && chatId) {
        const summaryText = [
          '🛡️ <b>DeFAI 3-Agent Swarm (SHADOW MODE)</b>',
          ...logs.map((l) => `• <b>${l.agent_name_sk}</b> [${l.status_sk}]: ${l.reason_sk}`),
        ].join('\n');
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: summaryText, parse_mode: 'HTML' }),
        });
      }
    } catch {
      // Telegram summary is strictly best-effort
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      runId,
      executionMode: 'SHADOW_MODE',
      halted: false,
      logs,
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});
