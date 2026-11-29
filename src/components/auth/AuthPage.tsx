import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import { Button, KendyLogo, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export function AuthPage({
  onOpenManual,
  initialResetToken,
}: {
  onOpenManual: () => void;
  initialResetToken?: string | null;
}) {
  const { loginWithEmail, verifyTwoFactorLogin, registerWithEmail, loginWithGoogle, notifyToast } = useAuth();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset' | '2fa'>(
    initialResetToken ? 'reset' : 'login'
  );
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // 2FA challenge state
  const [tfaChallengeToken, setTfaChallengeToken] = useState('');
  const [tfaMethod, setTfaMethod] = useState<'totp' | 'sms'>('totp');
  const [tfaMaskedPhone, setTfaMaskedPhone] = useState<string | null>(null);
  const [tfaSmsPreview, setTfaSmsPreview] = useState<string | null>(null);
  const [tfaCode, setTfaCode] = useState('');

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  // Register fields
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  // Forgot / Reset fields
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Legal modals
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await loginWithEmail(loginEmail, loginPassword, rememberMe);
      if (res.requiresTwoFactor && res.challengeToken) {
        setTfaChallengeToken(res.challengeToken);
        setTfaMethod(res.method || 'totp');
        setTfaMaskedPhone(res.maskedPhone || null);
        setTfaSmsPreview(res.smsPreviewCode || null);
        setTfaCode('');
        setMode('2fa');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao entrar no KendyWeb.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await verifyTwoFactorLogin(tfaChallengeToken, tfaCode, rememberMe);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Código de verificação inválido.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendSms = async () => {
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ smsPreviewCode?: string }>('/api/auth/resend-2fa-sms', {
        method: 'POST',
        body: JSON.stringify({ challengeToken: tfaChallengeToken }),
      });
      setTfaSmsPreview(res.smsPreviewCode || null);
      notifyToast('Novo SMS enviado', `Verifique o número ${tfaMaskedPhone || ''}`, 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao reenviar SMS.');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (regPassword !== regConfirm) {
      setErrorMsg('As senhas informadas não conferem.');
      return;
    }
    if (!acceptedTerms) {
      setErrorMsg('Você precisa aceitar os Termos de Uso e a Política de Privacidade.');
      return;
    }
    setSubmitting(true);
    try {
      await registerWithEmail({
        fullName,
        email: regEmail,
        password: regPassword,
        confirmPassword: regConfirm,
        acceptedTerms,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível criar sua conta.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string; resetToken?: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: forgotEmail }),
      });
      setInfoMsg(res.message);
      if (res.resetToken) {
        setResetToken(res.resetToken);
        setMode('reset');
        notifyToast('Link seguro gerado', 'Defina sua nova senha abaixo.', 'success');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao solicitar recuperação.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          token: resetToken,
          newPassword,
          confirmPassword: confirmNewPassword,
        }),
      });
      notifyToast('Senha redefinida', res.message, 'success');
      setInfoMsg(res.message);
      setMode('login');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao redefinir senha.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Não foi possível autenticar com Google.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F3F5F7] dark:bg-[#0F171C]">
      {/* Left Presentation Panel */}
      <div className="relative lg:w-[54%] bg-[#142B35] text-white flex flex-col justify-between p-8 lg:p-14 overflow-hidden">
        {/* Subtle Architectural Grid & Gold Ambient SVG */}
        <svg
          className="absolute inset-0 w-full h-full opacity-20 pointer-events-none"
          xmlns="http://www.w3.org/2000/svg"
          preserveAspectRatio="none"
          viewBox="0 0 800 800"
        >
          <defs>
            <pattern id="kw-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#D6B45B" strokeWidth="0.4" strokeOpacity="0.35" />
            </pattern>
            <linearGradient id="kw-curve" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#D6B45B" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#142B35" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect width="800" height="800" fill="url(#kw-grid)" />
          <path d="M0 580 C 200 470, 420 640, 800 320 L 800 800 L 0 800 Z" fill="url(#kw-curve)" />
        </svg>

        <div className="relative z-10 flex items-center justify-between gap-4">
          <KendyLogo light size="lg" />
          <button
            type="button"
            onClick={onOpenManual}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-[#D6B45B] transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Manual do Usuário
          </button>
        </div>

        <div className="relative z-10 my-10 lg:my-0 space-y-8 max-w-xl">
          <div className="space-y-4">
            <p className="text-xs font-medium tracking-wider uppercase text-[#D6B45B]">
              Gerenciamento Financeiro Pessoal
            </p>
            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-display font-bold leading-[1.12] tracking-tight text-balance">
              Organize seu dinheiro. Controle seu futuro.
            </h1>
            <p className="text-base text-slate-300 leading-relaxed">
              Uma plataforma inteligente para gerenciar suas contas, receitas, despesas, cartões e objetivos financeiros com segurança, organização e clareza.
            </p>
          </div>

          {/* Illustrative Dashboard Preview Card (clearly labeled as illustrative) */}
          <div className="rounded-xl bg-[#0F2129]/90 border border-white/10 p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <span className="text-xs font-medium text-slate-300">
                Prévia ilustrativa do painel · Valores fictícios de exemplo
              </span>
              <span className="text-xs text-[#D6B45B] font-mono-tabular">R$ · BRL</span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-white/5 border border-white/5">
                <p className="text-[11px] text-slate-400">Saldo consolidado</p>
                <p className="text-base font-display font-semibold text-white font-mono-tabular mt-1">
                  R$ 24.850,00
                </p>
              </div>
              <div className="p-3 rounded-lg bg-white/5 border border-white/5">
                <p className="text-[11px] text-slate-400">Receitas do mês</p>
                <p className="text-base font-display font-semibold text-emerald-400 font-mono-tabular mt-1">
                  + R$ 11.400,00
                </p>
              </div>
              <div className="p-3 rounded-lg bg-white/5 border border-white/5">
                <p className="text-[11px] text-slate-400">Despesas do mês</p>
                <p className="text-base font-display font-semibold text-rose-400 font-mono-tabular mt-1">
                  - R$ 5.290,00
                </p>
              </div>
            </div>
            <div className="pt-1">
              <svg viewBox="0 0 420 72" className="w-full h-16 overflow-visible">
                <defs>
                  <linearGradient id="demo-chart-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#D6B45B" stopOpacity="0.35" />
                    <stop offset="100%" stopColor="#D6B45B" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 58 Q 60 52, 110 44 T 220 32 T 330 22 T 420 10 L 420 72 L 0 72 Z"
                  fill="url(#demo-chart-grad)"
                />
                <path
                  d="M0 58 Q 60 52, 110 44 T 220 32 T 330 22 T 420 10"
                  fill="none"
                  stroke="#D6B45B"
                  strokeWidth="2.2"
                />
                <circle cx="420" cy="10" r="3.5" fill="#D6B45B" />
              </svg>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#D6B45B]" />
            Ambiente individual isolado
          </span>
          <span>Criptografia de credenciais</span>
          <span>Sincronização em tempo real</span>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="flex-1 flex flex-col justify-center items-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
              {mode === 'login' && 'Acesse sua conta'}
              {mode === 'register' && 'Crie sua conta no KendyWeb'}
              {mode === 'forgot' && 'Recuperar senha'}
              {mode === 'reset' && 'Definir nova senha'}
              {mode === '2fa' && 'Verificação em duas etapas'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Gerencie suas finanças com inteligência, organização e controle.
            </p>
          </div>

          {(mode === 'login' || mode === 'register') && (
            <div className="grid grid-cols-2 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                }}
                className={`py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#142B35]'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg(null);
                }}
                className={`py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#142B35]'
                }`}
              >
                Criar minha conta
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {infoMsg && (
            <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{infoMsg}</span>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className={labelCls}>E-mail</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="seu@email.com"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Senha</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className={`${inputCls} pl-9 pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label="Mostrar ou ocultar senha"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="rounded border-slate-300 text-[#142B35] focus:ring-[#D6B45B]"
                  />
                  Lembrar sessão
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMode('forgot');
                    setErrorMsg(null);
                  }}
                  className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                >
                  Esqueci minha senha
                </button>
              </div>

              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Autenticando...' : 'ENTRAR NO KENDYWEB'}
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </Button>

              <div className="relative py-2">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200 dark:border-slate-800" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="px-3 bg-[#F3F5F7] dark:bg-[#0F171C] text-slate-500">ou continue com</span>
                </div>
              </div>

              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="w-full bg-white dark:bg-[#19262E] border border-slate-300 dark:border-slate-700"
                onClick={handleGoogle}
                disabled={submitting}
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                Entrar com Google
              </Button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className={labelCls}>Nome completo</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Seu nome completo"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>E-mail</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="seu@email.com"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Senha</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Mín. 8 chars + números"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Confirmar senha</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={regConfirm}
                    onChange={(e) => setRegConfirm(e.target.value)}
                    placeholder="Repita a senha"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer"
                >
                  {showPassword ? 'Ocultar senhas' : 'Mostrar senhas'}
                </button>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-[#142B35] focus:ring-[#D6B45B]"
                />
                <span>
                  Li e aceito os{' '}
                  <button
                    type="button"
                    onClick={() => setLegalDoc('terms')}
                    className="font-semibold text-[#142B35] dark:text-[#D6B45B] underline cursor-pointer"
                  >
                    Termos de Uso
                  </button>{' '}
                  e a{' '}
                  <button
                    type="button"
                    onClick={() => setLegalDoc('privacy')}
                    className="font-semibold text-[#142B35] dark:text-[#D6B45B] underline cursor-pointer"
                  >
                    Política de Privacidade
                  </button>
                  .
                </span>
              </label>

              <Button type="submit" variant="gold" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Criando ambiente...' : 'CRIAR MINHA CONTA'}
              </Button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div>
                <label className={labelCls}>E-mail cadastrado</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="seu@email.com"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Gerando link...' : 'Enviar link de recuperação'}
              </Button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full text-center text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-[#142B35] cursor-pointer"
              >
                Voltar para o login
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <div>
                <label className={labelCls}>Token de recuperação</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className={`${inputCls} pl-9 font-mono text-xs`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Nova senha</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres com letras e números"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Confirmar nova senha</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  className={inputCls}
                />
              </div>
              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Atualizando senha...' : 'Atualizar senha'}
              </Button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className="w-full text-center text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
              >
                Voltar para o login
              </button>
            </form>
          )}

          {mode === '2fa' && (
            <form onSubmit={handleVerify2FA} className="space-y-4">
              <div className="p-3.5 rounded-lg bg-slate-100 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 space-y-1">
                <p className="font-semibold">
                  {tfaMethod === 'totp'
                    ? 'Digite o código de 6 dígitos do seu aplicativo autenticador (Google Authenticator ou Authy).'
                    : `Enviamos um código de 6 dígitos por SMS para ${tfaMaskedPhone || 'seu celular cadastrado'}.`}
                </p>
                {tfaMethod === 'sms' && tfaSmsPreview && (
                  <p className="text-[11px] text-[#142B35] dark:text-[#D6B45B] font-mono-tabular">
                    Código SMS gerado (ambiente de verificação): <strong>{tfaSmsPreview}</strong>
                  </p>
                )}
              </div>

              <div>
                <label className={labelCls}>Código de verificação ou código de recuperação</label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={tfaCode}
                  onChange={(e) => setTfaCode(e.target.value)}
                  placeholder="000000 ou XXXX-XXXX"
                  className={`${inputCls} text-center font-mono-tabular text-base tracking-widest`}
                />
              </div>

              <Button type="submit" variant="primary" size="lg" className="w-full" disabled={submitting}>
                {submitting ? 'Verificando...' : 'Confirmar e entrar'}
              </Button>

              <div className="flex items-center justify-between text-xs pt-1">
                {tfaMethod === 'sms' ? (
                  <button
                    type="button"
                    onClick={handleResendSms}
                    className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                  >
                    Reenviar código SMS
                  </button>
                ) : (
                  <span className="text-slate-400">Também aceita código de backup</span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setErrorMsg(null);
                  }}
                  className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer"
                >
                  Voltar ao login
                </button>
              </div>
            </form>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setLegalDoc('terms')} className="hover:underline cursor-pointer">
                Termos de Uso
              </button>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={() => setLegalDoc('privacy')} className="hover:underline cursor-pointer">
                Política de Privacidade
              </button>
            </div>
            <button type="button" onClick={onOpenManual} className="hover:underline cursor-pointer">
              Manual do Usuário
            </button>
          </div>
        </div>
      </div>

      <Modal
        open={legalDoc !== null}
        onClose={() => setLegalDoc(null)}
        title={legalDoc === 'terms' ? 'Termos de Uso — KendyWeb' : 'Política de Privacidade — KendyWeb'}
      >
        <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {legalDoc === 'terms' ? (
            <>
              <p>
                O <strong>KendyWeb</strong> é uma plataforma pessoal de organização e controle financeiro. Os dados inseridos pertencem exclusivamente ao usuário autenticado.
              </p>
              <p>
                Você é responsável pela confidencialidade de suas credenciais e pela veracidade dos lançamentos cadastrados. O sistema adota isolamento multiusuário em nível de servidor.
              </p>
            </>
          ) : (
            <>
              <p>
                Em conformidade com a Lei Geral de Proteção de Dados (LGPD), o KendyWeb armazena seus dados financeiros com isolamento por usuário e criptografia de credenciais via scrypt com salt individual.
              </p>
              <p>
                Administradores não possuem acesso indiscriminado aos registros financeiros privados dos usuários. Você pode exportar seu backup ou solicitar a exclusão da conta a qualquer momento em Meu Perfil.
              </p>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
