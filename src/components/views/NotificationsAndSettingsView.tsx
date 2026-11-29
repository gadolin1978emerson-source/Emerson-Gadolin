import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiFetch, formatDateBR } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, inputCls, labelCls } from '../ui/Primitives.tsx';

export function NotificationsAndSettingsView({
  initialSection = 'profile',
}: {
  initialSection?: 'notifications' | 'profile' | 'preferences' | 'security' | 'admin' | 'backup';
}) {
  const { user, refreshMe, logout, notifyToast, realtimeTick } = useAuth();
  const [section, setSection] = useState(initialSection);

  // Profile & Password
  const [fullName, setFullName] = useState(user?.profile?.fullName || '');
  const [avatarUrl, setAvatarUrl] = useState(user?.profile?.avatarUrl || '');
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [sessions, setSessions] = useState<Array<Record<string, unknown>>>([]);
  const [deleteAccountConfirm, setDeleteAccountConfirm] = useState(false);

  // 2FA State
  const [tfaStatus, setTfaStatus] = useState<{
    enabled: boolean;
    method: 'totp' | 'sms';
    phoneNumber: string | null;
    maskedPhone: string | null;
    remainingBackupCodes?: number;
  } | null>(null);
  const [tfaSetupTab, setTfaSetupTab] = useState<'totp' | 'sms'>('totp');
  const [totpQr, setTotpQr] = useState<{ secret: string; qrCodeDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [smsPhone, setSmsPhone] = useState('');
  const [smsSentInfo, setSmsSentInfo] = useState<{ maskedPhone: string; smsPreviewCode?: string } | null>(null);
  const [smsCode, setSmsCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  // Notifications
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [notifFilter, setNotifFilter] = useState('all');

  // Preferences
  const [notifyDaysBefore, setNotifyDaysBefore] = useState<number[]>([0, 1, 3, 7]);
  const [browserNotifs, setBrowserNotifs] = useState(false);
  const [autoCloseInvoices, setAutoCloseInvoices] = useState(true);

  // Versions & Admin
  const [versionsData, setVersionsData] = useState<{ currentVersion: string; versions: Array<Record<string, unknown>> } | null>(null);
  const [adminData, setAdminData] = useState<{
    status: string;
    totalUsers: number;
    users: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
  } | null>(null);
  const [newVer, setNewVer] = useState('');
  const [newVerTitle, setNewVerTitle] = useState('');
  const [newVerNotes, setNewVerNotes] = useState('');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadData = async () => {
    const [notifs, sess, tfa, settings, vers] = await Promise.all([
      apiFetch<Array<Record<string, unknown>>>('/api/notifications'),
      apiFetch<Array<Record<string, unknown>>>('/api/me/sessions'),
      apiFetch<typeof tfaStatus>('/api/2fa/status'),
      apiFetch<{ notifyDaysBefore: string; browserNotifications: boolean; autoCloseInvoices: boolean } | null>('/api/settings'),
      apiFetch<{ currentVersion: string; versions: Array<Record<string, unknown>> }>('/api/versions'),
    ]);
    setNotifications(notifs);
    setSessions(sess);
    setTfaStatus(tfa);
    setVersionsData(vers);

    if (settings) {
      try {
        setNotifyDaysBefore(JSON.parse(settings.notifyDaysBefore));
      } catch {
        // default
      }
      setBrowserNotifs(settings.browserNotifications);
      setAutoCloseInvoices(settings.autoCloseInvoices);
    }

    if (user?.role === 'admin') {
      try {
        const adm = await apiFetch<typeof adminData>('/api/admin/overview');
        setAdminData(adm);
      } catch {
        // not admin
      }
    }
  };

  useEffect(() => {
    void loadData();
  }, [realtimeTick, user?.role]);

  const filteredNotifs = notifications.filter((n) => {
    if (notifFilter === 'unread') return !n.isRead;
    if (notifFilter === 'read') return Boolean(n.isRead);
    if (notifFilter === 'budget') return n.type === 'budget';
    if (notifFilter === 'due') return n.type === 'due_date' || n.type === 'payable' || n.type === 'invoice';
    return true;
  });

  const daysChoices = [
    { val: 0, label: 'No dia' },
    { val: 1, label: '1 dia antes' },
    { val: 3, label: '3 dias antes' },
    { val: 5, label: '5 dias antes' },
    { val: 7, label: '7 dias antes' },
    { val: 15, label: '15 dias antes' },
    { val: 30, label: '30 dias antes' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
          Configurações, Segurança & Central de Notificações
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Perfil, autenticação em duas etapas (2FA via App ou SMS), preferências, backup e versões
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg w-fit">
        {[
          { id: 'profile', label: 'Meu Perfil' },
          { id: 'security', label: 'Segurança & 2FA' },
          { id: 'notifications', label: 'Notificações' },
          { id: 'preferences', label: 'Preferências' },
          { id: 'backup', label: 'Backup & Versões' },
          ...(user?.role === 'admin' ? [{ id: 'admin', label: 'Administração' }] : []),
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id as typeof section)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              section === t.id
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* PROFILE */}
      {section === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-6 space-y-4">
            <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Dados Pessoais
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/me', {
                  method: 'PATCH',
                  body: JSON.stringify({ fullName, avatarUrl: avatarUrl || null }),
                });
                await refreshMe();
                notifyToast('Perfil atualizado', undefined, 'success');
              }}
              className="space-y-4"
            >
              <div>
                <label className={labelCls}>Nome completo</label>
                <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>E-mail vinculado</label>
                <input disabled value={user?.email || ''} className={`${inputCls} opacity-70`} />
              </div>
              <div>
                <label className={labelCls}>Data de cadastro</label>
                <input disabled value={formatDateBR(user?.createdAt)} className={`${inputCls} opacity-70`} />
              </div>
              <div>
                <label className={labelCls}>URL do Avatar (ou envie foto abaixo)</label>
                <input value={avatarUrl} onChange={(e) => setAvatarUrl(e.target.value)} placeholder="https://..." className={inputCls} />
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button type="submit">Salvar perfil</Button>
                <Button type="button" variant="secondary" onClick={logout}>
                  Encerrar sessão atual
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Privacidade & Conta (LGPD)
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Seus dados financeiros pertencem exclusivamente a você e são isolados em nível de servidor. Caso deseje encerrar sua conta permanentemente, você pode registrar uma solicitação abaixo.
            </p>
            {user?.profile?.deletionRequestedAt ? (
              <p className="text-xs text-amber-600 font-medium">
                Solicitação de exclusão registrada em {formatDateBR(user.profile.deletionRequestedAt)}.
              </p>
            ) : (
              <Button variant="danger" size="sm" onClick={() => setDeleteAccountConfirm(true)}>
                Solicitar exclusão de conta
              </Button>
            )}
          </Card>
        </div>
      )}

      {/* SECURITY & 2FA */}
      {section === 'security' && (
        <div className="space-y-6">
          {/* 2FA Management Card */}
          <Card className="p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-lg bg-[#142B35] text-[#D6B45B]">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                    Autenticação de Dois Fatores (2FA)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Proteja sua conta exigindo um segundo código por Aplicativo Autenticador (Google Authenticator / Authy) ou SMS após a senha.
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-semibold ${
                  tfaStatus?.enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                }`}
              >
                {tfaStatus?.enabled
                  ? `Ativo (${tfaStatus.method === 'totp' ? 'Aplicativo Autenticador' : `SMS ${tfaStatus.maskedPhone}`})`
                  : 'Desativado'}
              </span>
            </div>

            {tfaStatus?.enabled ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={async () => {
                      const res = await apiFetch<{ backupCodes: string[] }>('/api/2fa/regenerate-backup-codes', {
                        method: 'POST',
                      });
                      setBackupCodes(res.backupCodes);
                      notifyToast('Códigos de recuperação gerados', 'Guarde em local seguro.', 'success');
                    }}
                  >
                    <KeyRound className="w-4 h-4" />
                    Gerar novos códigos de recuperação ({tfaStatus.remainingBackupCodes ?? 0} restantes)
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={async () => {
                      await apiFetch('/api/2fa/disable', { method: 'POST' });
                      setBackupCodes(null);
                      notifyToast('2FA desativado', undefined, 'warning');
                      void loadData();
                    }}
                  >
                    Desativar 2FA
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => setTfaSetupTab('totp')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      tfaSetupTab === 'totp'
                        ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Aplicativo Autenticador (TOTP)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTfaSetupTab('sms')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      tfaSetupTab === 'sms'
                        ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Verificação por SMS
                  </button>
                </div>

                {tfaSetupTab === 'totp' ? (
                  <div className="space-y-4">
                    {!totpQr ? (
                      <Button
                        onClick={async () => {
                          const res = await apiFetch<{ secret: string; qrCodeDataUrl: string }>('/api/2fa/totp/setup', {
                            method: 'POST',
                          });
                          setTotpQr(res);
                        }}
                      >
                        <Smartphone className="w-4 h-4" />
                        Configurar Google Authenticator / Authy
                      </Button>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                        <div className="flex flex-col items-center p-4 rounded-xl bg-white border border-slate-200 w-fit">
                          <img src={totpQr.qrCodeDataUrl} alt="QR Code 2FA KendyWeb" className="w-44 h-44" />
                          <p className="text-[11px] font-mono text-slate-600 mt-2 select-all">
                            Chave: {totpQr.secret}
                          </p>
                        </div>
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            try {
                              const res = await apiFetch<{ backupCodes: string[] }>('/api/2fa/totp/verify-enable', {
                                method: 'POST',
                                body: JSON.stringify({ code: totpCode }),
                              });
                              setBackupCodes(res.backupCodes);
                              setTotpQr(null);
                              setTotpCode('');
                              notifyToast('2FA ativado!', 'Aplicativo autenticador vinculado.', 'success');
                              void loadData();
                            } catch (err) {
                              notifyToast('Erro', err instanceof Error ? err.message : 'Código inválido', 'error');
                            }
                          }}
                          className="space-y-3"
                        >
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            1. Escaneie o QR Code no Google Authenticator ou Authy (ou insira a chave manual).<br />
                            2. Digite o código de 6 dígitos gerado pelo aplicativo:
                          </p>
                          <input
                            required
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value)}
                            placeholder="000000"
                            className={`${inputCls} font-mono-tabular text-center tracking-widest`}
                          />
                          <Button type="submit">Verificar e ativar 2FA</Button>
                        </form>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4 max-w-md">
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          const res = await apiFetch<{ maskedPhone: string; smsPreviewCode?: string }>(
                            '/api/2fa/sms/setup',
                            { method: 'POST', body: JSON.stringify({ phoneNumber: smsPhone }) }
                          );
                          setSmsSentInfo(res);
                          notifyToast('Código SMS enviado', res.maskedPhone, 'success');
                        } catch (err) {
                          notifyToast('Erro', err instanceof Error ? err.message : '', 'error');
                        }
                      }}
                      className="flex gap-2 items-end"
                    >
                      <div className="flex-1">
                        <label className={labelCls}>Número de celular com DDD</label>
                        <input
                          required
                          value={smsPhone}
                          onChange={(e) => setSmsPhone(e.target.value)}
                          placeholder="+55 11 99999-9999"
                          className={inputCls}
                        />
                      </div>
                      <Button type="submit">Enviar código</Button>
                    </form>

                    {smsSentInfo && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            const res = await apiFetch<{ backupCodes: string[] }>('/api/2fa/sms/verify-enable', {
                              method: 'POST',
                              body: JSON.stringify({ code: smsCode }),
                            });
                            setBackupCodes(res.backupCodes);
                            setSmsSentInfo(null);
                            setSmsCode('');
                            notifyToast('2FA via SMS ativado!', undefined, 'success');
                            void loadData();
                          } catch (err) {
                            notifyToast('Erro', err instanceof Error ? err.message : 'Código incorreto', 'error');
                          }
                        }}
                        className="space-y-3 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700"
                      >
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          Código enviado para {smsSentInfo.maskedPhone}.
                          {smsSentInfo.smsPreviewCode && (
                            <span className="block mt-1 font-mono-tabular text-[#142B35] dark:text-[#D6B45B]">
                              Código SMS (verificação): <strong>{smsSentInfo.smsPreviewCode}</strong>
                            </span>
                          )}
                        </p>
                        <div className="flex gap-2">
                          <input
                            required
                            value={smsCode}
                            onChange={(e) => setSmsCode(e.target.value)}
                            placeholder="Código de 6 dígitos"
                            className={`${inputCls} font-mono-tabular`}
                          />
                          <Button type="submit">Ativar SMS</Button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}

            {backupCodes && (
              <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 space-y-2">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Códigos de recuperação de emergência (salve em local seguro):
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular text-xs">
                  {backupCodes.map((bc) => (
                    <div key={bc} className="px-2.5 py-1.5 rounded bg-white dark:bg-[#19262E] border border-amber-200 dark:border-amber-800 text-center">
                      {bc}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-6 space-y-4">
              <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#D6B45B]" />
                Alterar Senha
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiFetch('/api/me/change-password', {
                      method: 'POST',
                      body: JSON.stringify({
                        currentPassword: currPass,
                        newPassword: newPass,
                        confirmPassword: confirmPass,
                      }),
                    });
                    setCurrPass('');
                    setNewPass('');
                    setConfirmPass('');
                    notifyToast('Senha alterada com sucesso', undefined, 'success');
                  } catch (err) {
                    notifyToast('Erro', err instanceof Error ? err.message : '', 'error');
                  }
                }}
                className="space-y-3"
              >
                <div>
                  <label className={labelCls}>Senha atual</label>
                  <input type="password" value={currPass} onChange={(e) => setCurrPass(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Nova senha</label>
                  <input type="password" required value={newPass} onChange={(e) => setNewPass(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Confirmar nova senha</label>
                  <input type="password" required value={confirmPass} onChange={(e) => setConfirmPass(e.target.value)} className={inputCls} />
                </div>
                <Button type="submit">Atualizar senha</Button>
              </form>
            </Card>

            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                  Sessões Ativas
                </h3>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await apiFetch('/api/auth/logout-all', { method: 'POST' });
                    await logout();
                  }}
                >
                  Encerrar todas
                </Button>
              </div>
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {sessions.map((s) => (
                  <div
                    key={String(s.id)}
                    className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#142B35] dark:text-white truncate">
                        {String(s.deviceInfo || 'Navegador')} {s.isCurrent ? '(Sessão atual)' : ''}
                      </p>
                      <p className="text-slate-400">
                        Criada em {formatDateBR(String(s.createdAt))} · {s.revokedAt ? 'Revogada' : 'Ativa'}
                      </p>
                    </div>
                    {!s.revokedAt && !s.isCurrent && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/me/sessions/${s.id}`, { method: 'DELETE' });
                          void loadData();
                        }}
                        className="text-rose-500 cursor-pointer"
                      >
                        Revogar
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* NOTIFICATIONS CENTER */}
      {section === 'notifications' && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {[
                { id: 'all', label: 'Todas' },
                { id: 'unread', label: 'Não lidas' },
                { id: 'read', label: 'Lidas' },
                { id: 'due', label: 'Vencimentos' },
                { id: 'budget', label: 'Orçamento' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setNotifFilter(f.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    notifFilter === f.id ? 'bg-white dark:bg-[#19262E] shadow-sm' : 'text-slate-500'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                await apiFetch('/api/notifications/mark-read', { method: 'POST', body: JSON.stringify({}) });
                void loadData();
              }}
            >
              <CheckCheck className="w-4 h-4" />
              Marcar todas como lidas
            </Button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredNotifs.map((n) => (
              <div key={String(n.id)} className="flex items-start justify-between gap-4 py-3.5">
                <div className="flex items-start gap-3">
                  <Bell className={`w-4 h-4 mt-0.5 ${n.isRead ? 'text-slate-400' : 'text-[#D6B45B]'}`} />
                  <div>
                    <p className={`text-sm ${n.isRead ? 'text-slate-600 dark:text-slate-300' : 'font-semibold text-[#142B35] dark:text-white'}`}>
                      {String(n.title)}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">{String(n.message)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!n.isRead && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch('/api/notifications/mark-read', {
                          method: 'POST',
                          body: JSON.stringify({ id: n.id }),
                        });
                        void loadData();
                      }}
                      className="text-xs text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                    >
                      Marcar lida
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/notifications/${n.id}`, { method: 'DELETE' });
                      void loadData();
                    }}
                    className="p-1 text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {filteredNotifs.length === 0 && (
              <p className="py-10 text-center text-xs text-slate-400">Nenhuma notificação nesta categoria.</p>
            )}
          </div>
        </Card>
      )}

      {/* PREFERENCES */}
      {section === 'preferences' && (
        <Card className="p-6 space-y-5 max-w-2xl">
          <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
            Preferências Financeiras & Antecedência de Alertas
          </h2>
          <div className="space-y-3">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Antecedência para avisos de contas a pagar, receber e faturas:
            </p>
            <div className="flex flex-wrap gap-2">
              {daysChoices.map((d) => {
                const active = notifyDaysBefore.includes(d.val);
                return (
                  <button
                    key={d.val}
                    type="button"
                    onClick={() =>
                      setNotifyDaysBefore((prev) =>
                        prev.includes(d.val) ? prev.filter((x) => x !== d.val) : [...prev, d.val]
                      )
                    }
                    className={`px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                      active
                        ? 'bg-[#142B35] text-white border-[#142B35] dark:bg-[#D6B45B] dark:text-[#142B35]'
                        : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={browserNotifs}
              onChange={async (e) => {
                const checked = e.target.checked;
                if (checked && 'Notification' in window) {
                  await Notification.requestPermission();
                }
                setBrowserNotifs(checked);
              }}
              className="rounded border-slate-300"
            />
            Ativar notificações no navegador quando permitido
          </label>

          <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoCloseInvoices}
              onChange={(e) => setAutoCloseInvoices(e.target.checked)}
              className="rounded border-slate-300"
            />
            Sinalizar fechamento automático de faturas na data de corte
          </label>

          <Button
            onClick={async () => {
              await apiFetch('/api/settings', {
                method: 'PATCH',
                body: JSON.stringify({
                  notifyDaysBefore,
                  browserNotifications: browserNotifs,
                  autoCloseInvoices,
                }),
              });
              notifyToast('Preferências salvas!', undefined, 'success');
            }}
          >
            Salvar preferências
          </Button>
        </Card>
      )}

      {/* BACKUP & VERSIONS */}
      {section === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-6 space-y-4">
            <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Backup & Restauração de Dados
            </h2>
            <p className="text-xs text-slate-500">
              Exporte todas as suas informações financeiras em formato JSON estruturado ou restaure registros a partir de um backup anterior.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                onClick={async () => {
                  const data = await apiFetch<Record<string, unknown>>('/api/backup/export');
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `kendyweb_backup_${new Date().toISOString().slice(0, 10)}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  notifyToast('Backup exportado!', undefined, 'success');
                }}
              >
                <Download className="w-4 h-4" />
                Exportar Backup Completo
              </Button>
              <label className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-100 dark:bg-slate-800 text-[#142B35] dark:text-white cursor-pointer hover:bg-slate-200">
                <Upload className="w-4 h-4" />
                Restaurar Backup JSON
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const parsed = JSON.parse(await file.text());
                    const res = await apiFetch<{ restoredCount: number }>('/api/backup/restore', {
                      method: 'POST',
                      body: JSON.stringify(parsed),
                    });
                    notifyToast('Backup restaurado', `${res.restoredCount} registros importados.`, 'success');
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Controle de Versões ({versionsData?.currentVersion || '1.0.0'})
              </h2>
              <Button size="sm" variant="secondary" onClick={() => void loadData()}>
                <RefreshCw className="w-3.5 h-3.5" />
                Verificar atualizações
              </Button>
            </div>
            <div className="space-y-3 max-h-60 overflow-y-auto">
              {(versionsData?.versions || []).map((v) => (
                <div key={String(v.id)} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="flex justify-between font-semibold text-[#142B35] dark:text-white">
                    <span>
                      v{String(v.version)} — {String(v.title)}
                    </span>
                    <span className="text-slate-400">{formatDateBR(String(v.publishedAt))}</span>
                  </div>
                  <p className="text-slate-500">{String(v.releaseNotes)}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* ADMIN AREA (Strictly audited, no indiscriminate financial data exposure) */}
      {section === 'admin' && user?.role === 'admin' && adminData && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-6 space-y-4">
              <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Usuários Cadastrados ({adminData.totalUsers})
              </h2>
              <p className="text-[11px] text-slate-400">
                Em conformidade com a política de privacidade, dados financeiros individuais não são expostos neste painel.
              </p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {adminData.users.map((u) => (
                  <div key={String(u.id)} className="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-medium text-[#142B35] dark:text-white">{String(u.fullName || u.email)}</p>
                      <p className="text-slate-400">
                        {String(u.email)} · {String(u.role)}
                      </p>
                    </div>
                    <span className="text-slate-400">{formatDateBR(String(u.createdAt))}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-6 space-y-4">
              <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Publicar Nova Versão do Sistema
              </h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/admin/versions', {
                    method: 'POST',
                    body: JSON.stringify({
                      version: newVer,
                      title: newVerTitle,
                      releaseNotes: newVerNotes,
                    }),
                  });
                  setNewVer('');
                  setNewVerTitle('');
                  setNewVerNotes('');
                  notifyToast('Versão publicada', 'Todos os clientes conectados foram notificados.', 'success');
                  void loadData();
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-2 gap-3">
                  <input required placeholder="Versão (ex: 1.1.0)" value={newVer} onChange={(e) => setNewVer(e.target.value)} className={inputCls} />
                  <input required placeholder="Título" value={newVerTitle} onChange={(e) => setNewVerTitle(e.target.value)} className={inputCls} />
                </div>
                <textarea required rows={2} placeholder="Notas de atualização..." value={newVerNotes} onChange={(e) => setNewVerNotes(e.target.value)} className={inputCls} />
                <Button type="submit">Publicar versão</Button>
              </form>
            </Card>
          </div>

          <Card className="p-6 space-y-3">
            <h3 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
              Logs de Auditoria Recentes
            </h3>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {adminData.auditLogs.map((log) => (
                <div key={String(log.id)} className="py-2 flex justify-between gap-4">
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {String(log.action)} · {String(log.resourceType)}
                  </span>
                  <span className="text-slate-400">{String(log.justification || '—')}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={deleteAccountConfirm}
        onClose={() => setDeleteAccountConfirm(false)}
        title="Solicitar exclusão de conta"
        message="Você confirma o registro de solicitação de exclusão da sua conta no KendyWeb?"
        confirmLabel="Confirmar solicitação"
        onConfirm={async () => {
          await apiFetch('/api/me/request-deletion', { method: 'POST', body: JSON.stringify({}) });
          setDeleteAccountConfirm(false);
          await refreshMe();
          notifyToast('Solicitação registrada', undefined, 'warning');
        }}
      />
    </div>
  );
}
