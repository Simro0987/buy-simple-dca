import { useState } from 'react';

export type NotifyChannel = 'ntfy' | 'discord' | 'email';
const KEY = 'phase10_notify_v1';

interface NotifyPrefs {
  channel: NotifyChannel;
  ntfyTopic: string;
  discordWebhook: string;
  email: string;
}
const DEF: NotifyPrefs = { channel: 'ntfy', ntfyTopic: '', discordWebhook: '', email: '' };
function read(): NotifyPrefs {
  try {
    return { ...DEF, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}) };
  } catch {
    return DEF;
  }
}

/** Phase 10 — Settings: notification channel for the 7:00 Autopilot + test message (sent from the browser). */
export function AutopilotNotifySettings() {
  const [p, setP] = useState<NotifyPrefs>(() => read());
  const [msg, setMsg] = useState('');
  const save = (patch: Partial<NotifyPrefs>) => {
    const n = { ...p, ...patch };
    setP(n);
    try {
      localStorage.setItem(KEY, JSON.stringify(n));
    } catch {
      /* ignore */
    }
  };
  const test = async () => {
    const text = 'Test 7:00 Autopilot · 🟢 ROZKAZ: ŽIADNA AKCIA.';
    try {
      if (p.channel === 'ntfy') {
        if (!p.ntfyTopic.trim()) return setMsg('Zadaj ntfy topic.');
        const t = p.ntfyTopic.trim();
        const r = await fetch(t.startsWith('http') ? t : `https://ntfy.sh/${encodeURIComponent(t)}`, { method: 'POST', body: text, headers: { Title: 'BTC Advisor test' } });
        setMsg(r.ok ? 'Test odoslaný na ntfy.' : `ntfy odpovedalo ${r.status}.`);
      } else if (p.channel === 'discord') {
        if (!/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\//.test(p.discordWebhook.trim())) return setMsg('Zadaj platný Discord webhook URL.');
        const r = await fetch(p.discordWebhook.trim(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text }) });
        setMsg(r.ok ? 'Test odoslaný na Discord.' : `Discord odpovedal ${r.status}.`);
      } else {
        setMsg('E-mail: neexistuje bezplatný spôsob bez kľúča/servera — test sa neodosiela. Použi ntfy alebo Discord.');
      }
    } catch {
      setMsg('Odoslanie zlyhalo (sieť / CORS).');
    }
  };
  const inp = 'mt-0.5 w-full min-w-0 rounded-md bg-black/40 border border-white/10 px-2 py-1 text-[11px] text-zinc-100';
  return (
    <section data-testid="autopilot-notify" className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3.5 space-y-2 min-w-0">
      <h3 className="text-xs font-semibold text-white">7:00 Autopilot · notifikácie</h3>
      <div className="flex gap-1 flex-wrap">
        {(['ntfy', 'discord', 'email'] as const).map((c) => (
          <button key={c} type="button" onClick={() => save({ channel: c })} className={`px-2 py-1 rounded-md text-[10px] border ${p.channel === c ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'border-white/10 text-zinc-400'}`}>
            {c === 'ntfy' ? 'ntfy.sh' : c === 'discord' ? 'Discord webhook' : 'E-mail (nedostupné)'}
          </button>
        ))}
      </div>
      {p.channel === 'ntfy' && (
        <label className="block text-[10px] text-zinc-400">
          ntfy topic
          <input value={p.ntfyTopic} onChange={(e) => save({ ntfyTopic: e.target.value })} className={inp} placeholder="moj-tajny-topic" />
        </label>
      )}
      {p.channel === 'discord' && (
        <label className="block text-[10px] text-zinc-400">
          Discord webhook URL
          <input value={p.discordWebhook} onChange={(e) => save({ discordWebhook: e.target.value })} className={inp} placeholder="https://discord.com/api/webhooks/…" />
        </label>
      )}
      {p.channel === 'email' && <p className="text-[10px] text-amber-200">E-mail nie je podporovaný: neexistuje bezplatný spôsob odoslania bez API kľúča alebo servera.</p>}
      <button type="button" data-testid="notify-test" onClick={test} className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-zinc-200">
        Odoslať testovaciu správu
      </button>
      {msg && <p className="text-[10px] text-zinc-300 break-words">{msg}</p>}
      <p className="text-[9px] text-zinc-500 leading-snug break-words">
        Nastavenie tu platí pre test z prehliadača a ukladá sa len lokálne. Ranný beh v GitHub Action nemá prístup k lokálnym nastaveniam: v repozitári → Settings → Secrets and variables → Actions pridaj <b>NTFY_TOPIC</b> (názov topicu) a/alebo <b>DISCORD_WEBHOOK_URL</b>. Bez nich Action len zapíše public/data/autopilot.json. E-mail Action neposiela.
      </p>
    </section>
  );
}
