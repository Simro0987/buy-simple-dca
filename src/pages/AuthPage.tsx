import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Lock, Mail, Loader2, ShieldCheck } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { isSiweAuthMode } from '@/lib/siweAuth';
import { SiweSignInCard } from '@/components/wallet/SiweSignInCard';

export default function AuthPage() {
  const { session, loading } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const siwe = isSiweAuthMode();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#000000] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (session) return <Navigate to="/" replace />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || password.length < 6) {
      toast.error('Zadaj platný e-mail a heslo (min. 6 znakov).');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) {
          toast.error(error.message || 'Prihlásenie zlyhalo.');
          return;
        }
        toast.success('Prihlásenie úspešné.');
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
        });
        if (error) {
          toast.error(error.message || 'Registrácia zlyhala.');
          return;
        }
        if (data.session) {
          toast.success('Účet bol vytvorený.');
          return;
        }
        toast.success('Účet bol vytvorený. Prihlás sa.');
        setMode('signin');
      }
    } catch {
      toast.error('Nepodarilo sa spojiť s prihlásením.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-transparent text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-sm obsidian-card p-6 sm:p-7 space-y-6">
        <div className="space-y-2 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/12 border border-emerald-500/28 flex items-center justify-center mx-auto shadow-[0_0_24px_-6px_rgba(16,185,129,0.45)]">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
          </div>
          <div className="space-y-1">
            <p className="obsidian-kicker text-emerald-400/90">Private Wealth Terminal</p>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              BTC Cycle Advisor
            </h1>
            <p className="text-xs text-zinc-400">
              Súkromný prístup · {siwe ? 'SIWE Peňaženka' : 'E-mail a heslo'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-1.5 pt-1">
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/25 bg-sky-400/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-300">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
              Arbitrum One
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-purple-400/25 bg-purple-500/12 px-2.5 py-0.5 text-[10px] font-medium text-purple-300">
              <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />
              Solana
            </span>
          </div>
        </div>

        {siwe ? (
          <SiweSignInCard />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#111620] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`py-2 rounded-lg text-xs font-medium transition ${
                  mode === 'signin'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Prihlásenie
              </button>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className={`py-2 rounded-lg text-xs font-medium transition ${
                  mode === 'signup'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                Registrácia
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">E-mail</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="meno@domena.sk"
                    className="w-full rounded-xl bg-[#111620] border border-white/[0.08] pl-10 pr-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60 transition"
                  />
                </div>
              </label>

              <label className="block space-y-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Heslo</span>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl bg-[#111620] border border-white/[0.08] pl-10 pr-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60 transition"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05080A] font-semibold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 transition shadow-[0_8px_24px_-8px_rgba(16,185,129,0.55)]"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                {mode === 'signin' ? 'Prihlásiť sa' : 'Vytvoriť súkromný účet'}
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
