// Phase 9 — central adapter registry. Adding a future exchange (Arcus, NEAR Intents) = one adapter file + one
// registerAdapter(...) line here. UI and engine read adapters only through this registry.
import type { ExecutionProvider } from './types';
import { deeplinkAdapters } from './deeplinks';
import { hyperliquidAdapter } from './adapters/hyperliquid.adapter';
import { lighterAdapter } from './adapters/lighter.adapter';

const registry = new Map<string, ExecutionProvider>();

export function registerAdapter(p: ExecutionProvider): void {
  if (registry.has(p.id)) throw new Error(`Adapter ${p.id} je už registrovaný.`);
  if (p.mode === 'api' && !p.executeSpotOrder) throw new Error(`API adapter ${p.id} musí mať executeSpotOrder.`);
  registry.set(p.id, p);
}

export function unregisterAdapter(id: string): void {
  registry.delete(id);
}

export function getAdapter(id: string): ExecutionProvider | null {
  return registry.get(id) ?? null;
}

export function listAdapters(): ExecutionProvider[] {
  return [...registry.values()];
}

for (const d of deeplinkAdapters) registerAdapter(d);
registerAdapter(hyperliquidAdapter);
registerAdapter(lighterAdapter);
