export function formatUsd(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `$${val.toLocaleString('sk-SK', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPriceUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return '—';
  const dec = val >= 1000 ? 0 : val >= 10 ? 2 : 4;
  return `$${val.toLocaleString('sk-SK', {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  })}`;
}

export function formatBtc(val: number | null | undefined, decimals = 6): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val.toLocaleString('sk-SK', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} BTC`;
}

export function formatPct(val: number | null | undefined, decimals = 1, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)} %`;
}

export function formatDateSk(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('sk-SK', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCountdownSk(expiresAtIso: string, nowMs = Date.now()): {
  expired: boolean;
  labelSk: string;
} {
  const exp = new Date(expiresAtIso).getTime();
  if (Number.isNaN(exp)) return { expired: false, labelSk: '—' };
  const diff = exp - nowMs;
  if (diff <= 0) return { expired: true, labelSk: 'EXPIROVANÝ (7D)' };
  const totalHours = Math.floor(diff / 3600000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return { expired: false, labelSk: `Ostáva ${days} d ${hours} h` };
}
