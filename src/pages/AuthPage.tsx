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
      <div className="min-h-screen bg-[#050505] flex items-center justify-center">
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
        const { error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
        });
        if (error) {
          toast.error(error.message || 'Registrácia zlyhala.');
          return;
        }
        toast.success('Účet bol vytvorený. Skontroluj e-mail alebo sa prihlás.');
        setMode('signin');
      }
    } catch {
      toast.error('Nepodarilo sa spojiť so Supabase Auth.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#0B0D11] border border-white/10 p-6 space-y-5 shadow-2xl">
        <div className="space-y-1.5 text-center">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-6 h-6 text-emerald-400" />
          </div>
          <h1 className="text-lg font-extrabold tracking-tight text-white">
            BTC Accumulation &amp; Cycle Advisor
          </h1>
          <p className="text-xs text-zinc-400">
            Súkromný prístup · {siwe ? 'SIWE Peňaženka' : 'Supabase Auth (RLS)'} · Arbitrum &amp; Solana
          </p>
        </div>

        {siwe ? (
          <SiweSignInCard />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/5 border border-white/10">
              <button
                type="button"
                onClick={() => setMode('signin')}
                className={`py-2 rounded-lg text-xs font-semibold transition ${
                  mode === 'signin' ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Prihlásenie
              </button>
              <button
                type="button"
                onClick={() => setMode('signup')}
                className={`py-2 rounded-lg text-xs font-semibold transition ${
                  mode === 'signup' ? 'bg-emerald-500 text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Registrácia
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">E-mail</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="meno@domena.sk"
                    className="w-full rounded-xl bg-white/5 border border-white/15 pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </label>

              <label className="block space-y-1">
                <span className="text-xs text-zinc-400">Heslo</span>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl bg-white/5 border border-white/15 pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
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
