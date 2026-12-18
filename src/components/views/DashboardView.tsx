import React, { useEffect, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  CalendarClock,
  Check,
  CreditCard,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatBRL, formatDateBR, sortCategoriesAlphabetical } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { BankBadge, Button, Card } from '../ui/Primitives.tsx';
import type { QuickActionKind } from '../modals/QuickTransactionModal.tsx';

interface UpcomingItem {
  id: number;
  source?: 'payable' | 'receivable' | 'transaction' | 'invoice';
  kind: 'payable' | 'receivable';
  description: string;
  dueDate: string;
  amountCents: number;
  accountId: number | null;
}

interface DashboardData {
  period: { start: string; end: string };
  kpis: {
    currentBalanceCents: number;
    projectedBalanceCents: number;
    totalIncomeCents: number;
    incomeDeltaPercent: number | null;
    totalExpenseCents: number;
    expenseDeltaPercent: number | null;
    accountsPayableCents: number;
    accountsPayablePeriodCents?: number;
    accountsPayableAllMonthsCents?: number;
    accountsPayableCount?: number;
    payablesCurrentMonthOnly?: boolean;
    accountsReceivableCents: number;
    accountsReceivablePeriodCents?: number;
    accountsReceivableAllMonthsCents?: number;
    accountsReceivableCount?: number;
    receivablesCurrentMonthOnly?: boolean;
    payablesBreakdown?: { billsCents: number; pendingTxCents: number; invoicesCents: number };
    receivablesBreakdown?: { billsCents: number; pendingTxCents: number };
  };
  accountCards: Array<{
    id: number;
    name: string;
    accountType: string;
    currentBalanceCents: number;
    projectedBalanceCents: number;
    periodDeltaCents: number;
    isDemoData: boolean;
    institution: { shortName: string; name: string; brandColor: string } | null;
  }>;
  charts: {
    expenseByCategory: Array<{ name: string; color: string; value: number }>;
    monthlySeries: Array<{
      month: string;
      label: string;
      incomeCents: number;
      expenseCents: number;
      balanceCents: number;
      netWorthCents: number;
    }>;
  };
  recentTransactions: Array<{
    id: number;
    type: string;
    description: string;
    amountCents: number;
    competenceDate: string;
    categoryId: number | null;
    accountId: number;
  }>;
  upcomingGroups: {
    overdue: UpcomingItem[];
    today: UpcomingItem[];
    tomorrow: UpcomingItem[];
    next7Days: UpcomingItem[];
  };
  upcomingSummary?: {
    payableTotalCents: number;
    receivableTotalCents: number;
    netCents: number;
  };
  reminders?: {
    referenceDate: string;
    expensesDueToday: Array<{
      id: number;
      source: 'payable' | 'transaction' | 'invoice';
      description: string;
      dueDate: string;
      amountCents: number;
      accountId: number | null;
    }>;
    expensesDueTodayTotalCents: number;
    expensesDueTodayCount: number;
    cardClosingReminders: Array<{
      cardId: number;
      cardName: string;
      issuerBank: string;
      color: string;
      closingDay: number;
      dueDay: number;
      referenceMonth: string;
      closingDate: string;
      dueDate: string;
      daysUntilClosing: number;
      closingStatus: 'overdue' | 'today' | 'soon' | 'upcoming';
      invoiceId: number | null;
      invoiceStatus: string;
      invoiceTotalCents: number;
    }>;
    totalRegisteredCards: number;
  };
  overdueHubPayments?: {
    paidOutflowsCents: number;
    receivedInflowsCents: number;
    totalSettledAllCents: number;
    paidCount: number;
    receivedCount: number;
    totalCount: number;
  };
  hasDemoData: boolean;
}

export function DashboardView({
  onQuickAction,
  onNavigate,
}: {
  onQuickAction: (kind: QuickActionKind) => void;
  onNavigate: (tab: string) => void;
}) {
  const { realtimeTick, notifyToast } = useAuth();
  const [period, setPeriod] = useState('month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [remindersClosed, setRemindersClosed] = useState(false);

  const getLocalTodayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period, today: getLocalTodayISO() });
      if (period === 'custom' && customStart && customEnd) {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }
      const [dash, cats] = await Promise.all([
        apiFetch<DashboardData>(`/api/dashboard?${qs.toString()}`),
        apiFetch<Array<{ id: number; name: string }>>('/api/categories'),
      ]);
      setData(dash);
      setCategories(sortCategoriesAlphabetical(cats));
    } catch (e) {
      notifyToast('Erro ao carregar painel', e instanceof Error ? e.message : '', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [period, customStart, customEnd, realtimeTick]);

  const handleQuickSettle = async (item: UpcomingItem) => {
    const fallbackAcc = data?.accountCards[0]?.id;
    const accId = item.accountId || fallbackAcc;
    const source = item.source || item.kind;
    if (!accId && source !== 'transaction') {
      notifyToast('Conta necessária', 'Cadastre uma conta bancária para liquidar.', 'warning');
      return;
    }
    try {
      if (source === 'transaction') {
        await apiFetch(`/api/transactions/${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ isSettled: true }),
        });
        notifyToast('Lançamento liquidado', 'Baixa registrada com sucesso.', 'success');
      } else if (source === 'invoice') {
        await apiFetch(`/api/credit-cards/invoices/${item.id}/pay`, {
          method: 'POST',
          body: JSON.stringify({ accountId: accId }),
        });
        notifyToast('Fatura paga', 'Pagamento da fatura registrado com sucesso.', 'success');
      } else if (item.kind === 'payable') {
        await apiFetch(`/api/payables/${item.id}/pay`, {
          method: 'POST',
          body: JSON.stringify({ accountId: accId, amountCents: item.amountCents }),
        });
        notifyToast('Conta paga', 'Pagamento registrado com sucesso.', 'success');
      } else {
        await apiFetch(`/api/receivables/${item.id}/receive`, {
          method: 'POST',
          body: JSON.stringify({ accountId: accId, amountCents: item.amountCents }),
        });
        notifyToast('Conta recebida', 'Recebimento registrado com sucesso.', 'success');
      }
      void load();
    } catch (e) {
      notifyToast('Erro na liquidação', e instanceof Error ? e.message : '', 'error');
    }
  };

  const handleClearDemo = async () => {
    await apiFetch('/api/me/demo-data', { method: 'DELETE' });
    notifyToast('Dados [DEMO] removidos', 'Seu painel agora exibe apenas dados reais.', 'success');
    void load();
  };

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const accMap = new Map((data?.accountCards || []).map((a) => [a.id, a.name]));

  const periodOptions = [
    { id: 'today', label: 'Hoje' },
    { id: '7d', label: '7 dias' },
    { id: '30d', label: '30 dias' },
    { id: '90d', label: '90 dias' },
    { id: 'month', label: 'Mês atual' },
    { id: 'prev_month', label: 'Mês anterior' },
    { id: 'year', label: 'Ano atual' },
    { id: 'custom', label: 'Personalizado' },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Period Filters */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Dashboard Financeiro
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {data ? `Período analisado: ${formatDateBR(data.period.start)} a ${formatDateBR(data.period.end)}` : 'Carregando indicadores...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            {periodOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  period === opt.id
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#142B35]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
              />
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
              />
            </div>
          )}
          {remindersClosed && data?.reminders && (
            <button
              type="button"
              onClick={() => setRemindersClosed(false)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5" />
              Lembretes ({data.reminders.expensesDueTodayCount + data.reminders.totalRegisteredCards})
            </button>
          )}
        </div>
      </div>

      {/* Top-Right Floating Medium Reminders Widget (Home Screen) */}
      {!remindersClosed && data?.reminders && (
        <aside
          aria-label="Lembretes financeiros do dia"
          className="fixed top-20 right-4 sm:right-6 z-30 w-[calc(100vw-2rem)] sm:w-[376px] max-h-[calc(100vh-7rem)] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#19262E] shadow-2xl overflow-hidden no-print"
        >
          <div className="px-4 py-3 bg-[#142B35] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-4 h-4 text-[#D6B45B] shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-display font-semibold leading-tight truncate">
                  Lembretes do Dia
                </h2>
                <p className="text-[11px] text-slate-300">
                  Data base atualizada: {formatDateBR(data.reminders.referenceDate)}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRemindersClosed(true)}
              title="Fechar lembretes"
              aria-label="Fechar lembretes"
              className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-4 overflow-y-auto text-xs">
            {/* Section 1: Planned expenses due today */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#142B35] dark:text-white uppercase tracking-wider text-[11px]">
                  Despesas previstas hoje ({data.reminders.expensesDueTodayCount})
                </span>
                <span className="font-mono-tabular font-semibold text-rose-600 dark:text-rose-400">
                  {formatBRL(data.reminders.expensesDueTodayTotalCents)}
                </span>
              </div>

              {data.reminders.expensesDueToday.length === 0 ? (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  Nenhuma despesa prevista vencendo em {formatDateBR(data.reminders.referenceDate)}.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {data.reminders.expensesDueToday.map((item) => (
                    <div
                      key={`${item.source}_${item.id}`}
                      className="flex items-center justify-between gap-2 p-2 rounded-lg bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900/50"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#142B35] dark:text-white truncate">{item.description}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.source === 'invoice'
                            ? 'Fatura vencendo hoje'
                            : item.source === 'transaction'
                            ? 'Despesa prevista'
                            : 'Conta a pagar'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono-tabular font-semibold text-rose-600 dark:text-rose-400">
                          {formatBRL(item.amountCents)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleQuickSettle({
                              ...item,
                              kind: 'payable',
                            })
                          }
                          title="Liquidar agora"
                          className="p-1 rounded bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigate('payables')}
                  className="text-[11px] font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                >
                  Abrir Contas a Pagar
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800" />

            {/* Section 2: Credit Card Closing Dates (All registered cards) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#142B35] dark:text-white uppercase tracking-wider text-[11px]">
                  <CreditCard className="w-3.5 h-3.5 text-[#D6B45B]" />
                  Fechamento dos cartões ({data.reminders.totalRegisteredCards})
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('cards')}
                  className="text-[11px] font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                >
                  Ver cartões
                </button>
              </div>

              {data.reminders.cardClosingReminders.length === 0 ? (
                <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  Nenhum cartão de crédito cadastrado no sistema.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {data.reminders.cardClosingReminders.map((card) => {
                    const statusLabel =
                      card.closingStatus === 'overdue'
                        ? `Fechou há ${Math.abs(card.daysUntilClosing)}d`
                        : card.closingStatus === 'today'
                        ? 'Fecha hoje!'
                        : card.daysUntilClosing === 1
                        ? 'Fecha amanhã'
                        : `Fecha em ${card.daysUntilClosing}d`;

                    const statusTone =
                      card.closingStatus === 'overdue'
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : card.closingStatus === 'today'
                        ? 'text-amber-700 dark:text-amber-300 font-semibold'
                        : card.closingStatus === 'soon'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-slate-500 dark:text-slate-400';

                    return (
                      <button
                        key={card.cardId}
                        type="button"
                        onClick={() => onNavigate('cards')}
                        className="w-full text-left flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 hover:border-[#D6B45B]/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: card.color || '#142B35' }}
                          />
                          <div className="min-w-0">
                            <p className="font-medium text-[#142B35] dark:text-white truncate">
                              {card.cardName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Fecha {formatDateBR(card.closingDate)} · Venc. {formatDateBR(card.dueDate)}
                            </p>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className={`text-[11px] ${statusTone}`}>{statusLabel}</p>
                          <p className="font-mono-tabular font-medium text-[#142B35] dark:text-slate-200">
                            {formatBRL(card.invoiceTotalCents)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Clearly Marked Demo Banner with 1-Click Removal */}
      {data?.hasDemoData && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <strong>MODO DEMONSTRAÇÃO:</strong> Os registros prefixados com <code className="font-mono">[DEMO]</code> são exemplos ilustrativos para exploração do sistema.
          </div>
          <Button size="sm" variant="secondary" onClick={handleClearDemo}>
            <Trash2 className="w-3.5 h-3.5" />
            Remover dados de demonstração
          </Button>
        </div>
      )}

      {/* 6 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {[
          {
            label: 'Saldo Atual',
            value: data ? formatBRL(data.kpis.currentBalanceCents) : '—',
            sub: 'Liquidado em contas',
            color: 'text-[#142B35] dark:text-white',
            valueSize: 'text-[15px]',
            delta: null as number | null,
            badge: null as string | null,
            onClick: () => onNavigate('accounts'),
          },
          {
            label: 'Saldo Projetado',
            value: data ? formatBRL(data.kpis.projectedBalanceCents) : '—',
            sub: 'Atual + receber − pagar',
            color: 'text-[#142B35] dark:text-[#D6B45B]',
            valueSize: 'text-[16px]',
            delta: null,
            badge: null,
            onClick: () => onNavigate('cashflow'),
          },
          {
            label: 'Total de Receitas',
            value: data ? formatBRL(data.kpis.totalIncomeCents) : '—',
            sub: 'No período selecionado',
            color: 'text-emerald-600 dark:text-emerald-400',
            valueSize: 'text-[16px]',
            delta: data?.kpis.incomeDeltaPercent ?? null,
            badge: null,
            onClick: () => onNavigate('transactions'),
          },
          {
            label: 'Total de Despesas',
            value: data ? formatBRL(data.kpis.totalExpenseCents) : '—',
            sub:
              data?.overdueHubPayments && data.overdueHubPayments.paidOutflowsCents > 0
                ? `Inclui ${formatBRL(data.overdueHubPayments.paidOutflowsCents)} em Contas Vencidas`
                : 'No período selecionado',
            color: 'text-rose-600 dark:text-rose-400',
            valueSize: 'text-[16px]',
            delta: data?.kpis.expenseDeltaPercent ?? null,
            badge: null,
            onClick: () => onNavigate('transactions'),
          },
          {
            label: 'Contas a Pagar',
            value: data ? formatBRL(data.kpis.accountsPayableCents) : '—',
            sub: data
              ? data.kpis.payablesCurrentMonthOnly !== false
                ? 'Mês atual · todos os itens'
                : `No período: ${formatBRL(data.kpis.accountsPayablePeriodCents ?? data.kpis.accountsPayableCents)}`
              : 'Em aberto / pendentes',
            color: 'text-rose-600 dark:text-rose-400',
            valueSize: 'text-[16px]',
            delta: null,
            badge: data ? `${data.kpis.accountsPayableCount ?? 0} em aberto` : null,
            onClick: () => onNavigate('payables'),
          },
          {
            label: 'Contas a Receber',
            value: data ? formatBRL(data.kpis.accountsReceivableCents) : '—',
            sub: data
              ? data.kpis.receivablesCurrentMonthOnly !== false
                ? 'Mês atual · todos os itens'
                : `No período: ${formatBRL(data.kpis.accountsReceivablePeriodCents ?? data.kpis.accountsReceivableCents)}`
              : 'Previsto a receber',
            color: 'text-emerald-600 dark:text-emerald-400',
            valueSize: 'text-[16px]',
            delta: null,
            badge: data ? `${data.kpis.accountsReceivableCount ?? 0} em aberto` : null,
            onClick: () => onNavigate('receivables'),
          },
        ].map((kpi) => (
          <Card
            key={kpi.label}
            className="p-4 flex flex-col justify-between cursor-pointer hover:border-[#D6B45B]/60 transition-colors"
          >
            <button type="button" onClick={kpi.onClick} className="text-left w-full cursor-pointer">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{kpi.label}</span>
                {kpi.delta !== null ? (
                  <span
                    className={`inline-flex items-center text-[11px] font-medium font-mono-tabular ${
                      kpi.delta >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {kpi.delta >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                    {Math.abs(kpi.delta)}%
                  </span>
                ) : kpi.badge ? (
                  <span className="text-[11px] font-medium text-slate-400 font-mono-tabular">{kpi.badge}</span>
                ) : null}
              </div>
              <p className={`${kpi.valueSize} font-display font-bold font-mono-tabular mt-2 ${kpi.color}`}>
                {kpi.value}
              </p>
              <p className="text-[11px] text-slate-400 mt-1">{kpi.sub}</p>
            </button>
          </Card>
        ))}
      </div>

      {/* Unified Bank Accounts Block */}
      {(() => {
        const accountCards = data?.accountCards ?? [];
        const totalCurrentCents = accountCards.reduce((sum, acc) => sum + acc.currentBalanceCents, 0);
        const totalProjectedCents = accountCards.reduce((sum, acc) => sum + acc.projectedBalanceCents, 0);
        const totalDeltaCents = accountCards.reduce((sum, acc) => sum + acc.periodDeltaCents, 0);

        return (
          <Card className="overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                  Contas Bancárias
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {loading && !data
                    ? 'Carregando contas...'
                    : accountCards.length === 0
                    ? 'Nenhuma conta cadastrada'
                    : `${accountCards.length} ${accountCards.length === 1 ? 'conta ativa' : 'contas ativas'} · Visão consolidada`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('accounts')}
                className="text-xs font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
              >
                Gerenciar contas
              </button>
            </div>

            {loading && !data ? (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-slate-200 dark:bg-slate-800" />
                      <div className="space-y-1.5">
                        <div className="w-32 h-3.5 rounded bg-slate-200 dark:bg-slate-800" />
                        <div className="w-24 h-2.5 rounded bg-slate-100 dark:bg-slate-800/70" />
                      </div>
                    </div>
                    <div className="flex items-center gap-8">
                      <div className="w-20 h-3.5 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="w-20 h-3.5 rounded bg-slate-200 dark:bg-slate-800 hidden sm:block" />
                      <div className="w-16 h-3.5 rounded bg-slate-200 dark:bg-slate-800 hidden sm:block" />
                    </div>
                  </div>
                ))}
              </div>
            ) : accountCards.length === 0 ? (
              <div className="p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Wallet className="w-5 h-5 text-slate-400 shrink-0" />
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Nenhuma conta bancária cadastrada ainda. Cadastre sua primeira conta para acompanhar saldos e extratos.
                  </p>
                </div>
                <Button size="sm" onClick={() => onNavigate('accounts')}>
                  <Plus className="w-4 h-4" />
                  Cadastrar conta
                </Button>
              </div>
            ) : (
              <>
                {/* Desktop / Tablet unified table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-slate-50/70 dark:bg-slate-800/40 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="text-left px-5 py-2.5">Conta</th>
                        <th className="text-right px-5 py-2.5">Saldo atual</th>
                        <th className="text-right px-5 py-2.5">Projetado</th>
                        <th className="text-right px-5 py-2.5">Variação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {accountCards.map((acc) => {
                        const isPositive = acc.periodDeltaCents >= 0;
                        return (
                          <tr
                            key={acc.id}
                            onClick={() => onNavigate('accounts')}
                            className="hover:bg-slate-50/80 dark:hover:bg-slate-800/35 transition-colors cursor-pointer"
                          >
                            <td className="px-5 py-3.5">
                              <div className="flex items-center gap-3 min-w-0">
                                <BankBadge
                                  shortName={acc.institution?.shortName || acc.name}
                                  brandColor={acc.institution?.brandColor || '#142B35'}
                                />
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#142B35] dark:text-white truncate">
                                    {acc.name}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {acc.institution?.name || 'Instituição Personalizada'} · {acc.accountType}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap">
                              <span className="font-mono-tabular font-semibold text-[#142B35] dark:text-white">
                                {formatBRL(acc.currentBalanceCents)}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap">
                              <span className="font-mono-tabular font-medium text-slate-600 dark:text-slate-300">
                                {formatBRL(acc.projectedBalanceCents)}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-right whitespace-nowrap">
                              <span
                                className={`inline-flex items-center justify-end gap-1 font-mono-tabular font-medium ${
                                  isPositive
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isPositive ? (
                                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                                )}
                                {isPositive ? '+' : ''}
                                {formatBRL(acc.periodDeltaCents)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 dark:bg-slate-800/70 border-t-2 border-slate-200 dark:border-slate-700">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-display font-bold text-[#142B35] dark:text-white">
                              Totais
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              ({accountCards.length} {accountCards.length === 1 ? 'conta' : 'contas'})
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <span className="font-mono-tabular font-bold text-sm text-[#142B35] dark:text-white">
                            {formatBRL(totalCurrentCents)}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <span className="font-mono-tabular font-bold text-sm text-[#142B35] dark:text-[#D6B45B]">
                            {formatBRL(totalProjectedCents)}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center justify-end gap-1 font-mono-tabular font-bold text-sm ${
                              totalDeltaCents >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {totalDeltaCents >= 0 ? (
                              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
                            )}
                            {totalDeltaCents >= 0 ? '+' : ''}
                            {formatBRL(totalDeltaCents)}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Mobile unified stacked list + bottom totals row */}
                <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
                  {accountCards.map((acc) => {
                    const isPositive = acc.periodDeltaCents >= 0;
                    return (
                      <div
                        key={acc.id}
                        onClick={() => onNavigate('accounts')}
                        className="p-4 space-y-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <BankBadge
                            shortName={acc.institution?.shortName || acc.name}
                            brandColor={acc.institution?.brandColor || '#142B35'}
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#142B35] dark:text-white truncate">
                              {acc.name}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {acc.institution?.name || 'Instituição Personalizada'} · {acc.accountType}
                            </p>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <span className="text-slate-400 block">Saldo atual</span>
                            <span className="font-mono-tabular font-semibold text-[#142B35] dark:text-white">
                              {formatBRL(acc.currentBalanceCents)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 block">Projetado</span>
                            <span className="font-mono-tabular font-medium text-slate-600 dark:text-slate-300">
                              {formatBRL(acc.projectedBalanceCents)}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-slate-400 block">Variação</span>
                            <span
                              className={`font-mono-tabular font-medium ${
                                isPositive
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {isPositive ? '+' : ''}
                              {formatBRL(acc.periodDeltaCents)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <div className="p-4 bg-slate-50 dark:bg-slate-800/70 border-t-2 border-slate-200 dark:border-slate-700 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-display font-bold uppercase tracking-wider text-[#142B35] dark:text-white">
                        Totais ({accountCards.length} {accountCards.length === 1 ? 'conta' : 'contas'})
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Saldo atual</span>
                        <span className="font-mono-tabular font-bold text-[#142B35] dark:text-white">
                          {formatBRL(totalCurrentCents)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Projetado</span>
                        <span className="font-mono-tabular font-bold text-[#142B35] dark:text-[#D6B45B]">
                          {formatBRL(totalProjectedCents)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-500 dark:text-slate-400 block">Variação</span>
                        <span
                          className={`font-mono-tabular font-bold ${
                            totalDeltaCents >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {totalDeltaCents >= 0 ? '+' : ''}
                          {formatBRL(totalDeltaCents)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </Card>
        );
      })()}

      {/* Interactive Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-4">
          <div>
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Receitas vs Despesas (6 meses)
            </h3>
            <p className="text-xs text-slate-500">Comparativo mensal consolidado</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(data?.charts.monthlySeries || []).map((m) => ({
                ...m,
                Receitas: m.incomeCents / 100,
                Despesas: m.expenseCents / 100,
              }))}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatBRL(Math.round(Number(val) * 100))} />
                <Bar dataKey="Receitas" fill="#16A34A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Despesas" fill="#DC2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div>
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Fluxo de Caixa & Evolução Patrimonial
            </h3>
            <p className="text-xs text-slate-500">Saldo acumulado e patrimônio líquido nos últimos 6 meses</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={(data?.charts.monthlySeries || []).map((m) => ({
                ...m,
                Saldo: m.balanceCents / 100,
                Patrimonio: m.netWorthCents / 100,
              }))}>
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatBRL(Math.round(Number(val) * 100))} />
                <Area type="monotone" dataKey="Saldo" stroke="#142B35" fill="#142B35" fillOpacity={0.18} />
                <Area type="monotone" dataKey="Patrimonio" stroke="#D6B45B" fill="#D6B45B" fillOpacity={0.22} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div>
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Despesas por Categoria
            </h3>
            <p className="text-xs text-slate-500">Distribuição no período selecionado</p>
          </div>
          {data && data.charts.expenseByCategory.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.charts.expenseByCategory.map((e) => ({ ...e, val: e.value / 100 }))}
                      dataKey="val"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {data.charts.expenseByCategory.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color || '#142B35'} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val) => formatBRL(Math.round(Number(val) * 100))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {data.charts.expenseByCategory.map((cat) => (
                  <div key={cat.name} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 truncate text-slate-600 dark:text-slate-300">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: cat.color }} />
                      {cat.name}
                    </span>
                    <span className="font-mono-tabular font-medium text-[#142B35] dark:text-white">
                      {formatBRL(cat.value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              Sem despesas registradas neste período.
            </div>
          )}
        </Card>

        {/* Upcoming Due Dates with Quick Settle */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Próximos Vencimentos
              </h3>
              <p className="text-xs text-slate-500">
                Liquidação rápida com 1 clique
                {data?.overdueHubPayments && data.overdueHubPayments.totalCount > 0
                  ? ` · Contas Vencidas pagas: ${formatBRL(data.overdueHubPayments.paidOutflowsCents)}`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('overdue_bills')}
                className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
              >
                Abrir Contas Vencidas
              </button>
              <CalendarClock className="w-4 h-4 text-[#D6B45B]" />
            </div>
          </div>

          {data && (
            <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-800 text-xs">
              <div>
                <span className="text-[11px] text-slate-400 block">Soma a pagar</span>
                <span className="font-mono-tabular font-semibold text-rose-600 dark:text-rose-400">
                  {formatBRL(data.upcomingSummary?.payableTotalCents ?? 0)}
                </span>
              </div>
              <div>
                <span className="text-[11px] text-slate-400 block">Soma a receber</span>
                <span className="font-mono-tabular font-semibold text-emerald-600 dark:text-emerald-400">
                  {formatBRL(data.upcomingSummary?.receivableTotalCents ?? 0)}
                </span>
              </div>
              <div className="text-right">
                <span className="text-[11px] text-slate-400 block">Saldo líquido</span>
                <span
                  className={`font-mono-tabular font-semibold ${
                    (data.upcomingSummary?.netCents ?? 0) >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatBRL(data.upcomingSummary?.netCents ?? 0)}
                </span>
              </div>
            </div>
          )}

          <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
            {[
              { title: 'Vencidas', items: data?.upcomingGroups.overdue || [], tone: 'text-rose-600 dark:text-rose-400' },
              { title: 'Vencem hoje', items: data?.upcomingGroups.today || [], tone: 'text-amber-600 dark:text-amber-400' },
              { title: 'Vencem amanhã', items: data?.upcomingGroups.tomorrow || [], tone: 'text-[#142B35] dark:text-white' },
              { title: 'Próximos 7 dias', items: data?.upcomingGroups.next7Days || [], tone: 'text-slate-600 dark:text-slate-300' },
            ].map((grp) =>
              grp.items.length > 0 ? (
                <div key={grp.title} className="space-y-1.5">
                  <p className={`text-[11px] font-semibold uppercase tracking-wider ${grp.tone}`}>{grp.title}</p>
                  {grp.items.map((item) => (
                    <div
                      key={`${item.source || item.kind}_${item.kind}_${item.id}`}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#142B35] dark:text-white truncate">{item.description}</p>
                        <p className="text-slate-400">
                          {item.source === 'invoice'
                            ? 'Fatura a pagar'
                            : item.kind === 'payable'
                            ? 'A pagar'
                            : 'A receber'}{' '}
                          · {formatDateBR(item.dueDate)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`font-mono-tabular font-semibold ${
                            item.kind === 'payable' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {formatBRL(item.amountCents)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleQuickSettle(item)}
                          className="p-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                          title="Liquidar agora"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null
            )}

            {data &&
              data.upcomingGroups.overdue.length === 0 &&
              data.upcomingGroups.today.length === 0 &&
              data.upcomingGroups.tomorrow.length === 0 &&
              data.upcomingGroups.next7Days.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-400">
                  Nenhum vencimento pendente nos próximos 7 dias.
                </div>
              )}
          </div>
        </Card>
      </div>

      {/* Recent Transactions Table */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
            Últimos Lançamentos
          </h3>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => onQuickAction('expense')}>
              <Plus className="w-3.5 h-3.5" />
              Novo lançamento
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onNavigate('transactions')}>
              Ver todos
            </Button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <th className="px-5 py-3 font-medium">Data</th>
                <th className="px-5 py-3 font-medium">Descrição</th>
                <th className="px-5 py-3 font-medium">Categoria</th>
                <th className="px-5 py-3 font-medium">Conta</th>
                <th className="px-5 py-3 font-medium">Tipo</th>
                <th className="px-5 py-3 font-medium text-right">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(data?.recentTransactions || []).map((tx) => {
                const isPos = tx.type === 'income' || tx.type === 'transfer_in';
                const isTransfer = tx.type === 'transfer_in' || tx.type === 'transfer_out';
                return (
                  <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 text-xs text-slate-500 font-mono-tabular">
                      {formatDateBR(tx.competenceDate)}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#142B35] dark:text-white">{tx.description}</td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {tx.categoryId ? catMap.get(tx.categoryId) || '—' : isTransfer ? 'Transferência' : 'Fatura / Outros'}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500">{accMap.get(tx.accountId) || '—'}</td>
                    <td className="px-5 py-3 text-xs">
                      <span
                        className={
                          isTransfer
                            ? 'text-blue-600 dark:text-blue-400 font-medium'
                            : isPos
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-rose-600 dark:text-rose-400 font-medium'
                        }
                      >
                        {isTransfer ? 'Transferência' : isPos ? 'Receita' : 'Despesa'}
                      </span>
                    </td>
                    <td
                      className={`px-5 py-3 text-right font-mono-tabular font-semibold ${
                        isTransfer
                          ? 'text-blue-600 dark:text-blue-400'
                          : isPos
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {isPos ? '+' : '-'} {formatBRL(tx.amountCents)}
                    </td>
                  </tr>
                );
              })}
              {data && data.recentTransactions.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-400">
                    Nenhum lançamento cadastrado ainda. Use o botão + no canto inferior direito para começar.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
