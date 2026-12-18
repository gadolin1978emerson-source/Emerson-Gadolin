import React, { useEffect, useState } from 'react';
import { CalendarCheck, Check, Plus, Trash2 } from 'lucide-react';
import {
  apiFetch,
  classifyLaunchDueStatus,
  formatBRL,
  formatDateBR,
  localTodayISO,
  parseCurrencyToCents,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

interface UnifiedPayableOverview {
  currentMonth: string;
  currentMonthOnly: boolean;
  items: Array<Record<string, unknown>>;
  summary: {
    openTotalCents: number;
    openCount: number;
    overdueTotalCents: number;
    paidTotalCents: number;
    breakdown: {
      billsCents: number;
      pendingTxCents: number;
      invoicesCents: number;
    };
    allMonthsOpenTotalCents: number;
    allMonthsOpenCount: number;
  };
}

interface UnifiedReceivableOverview {
  currentMonth: string;
  baseMonth: string;
  today: string;
  specificDate: string | null;
  currentMonthOnly: boolean;
  items: Array<Record<string, unknown>>;
  summary: {
    openTotalCents: number;
    openCount: number;
    overdueTotalCents: number;
    overdueCount: number;
    receivedTotalCents: number;
    registeredTotalCents: number;
    registeredOpenCents: number;
    registeredCount: number;
    breakdown: {
      billsCents: number;
      pendingTxCents: number;
    };
    allMonthsOpenTotalCents: number;
    allMonthsOpenCount: number;
    allMonthsRegisteredTotalCents: number;
    allMonthsRegisteredOpenCents: number;
    allOverdueToDateCents: number;
    allOverdueToDateCount: number;
  };
}

function formatMonthLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function PayablesReceivablesView({ mode }: { mode: 'payables' | 'receivables' }) {
  const { realtimeTick, notifyToast } = useAuth();
  const isPayable = mode === 'payables';
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [payableOverview, setPayableOverview] = useState<UnifiedPayableOverview | null>(null);
  const [receivableOverview, setReceivableOverview] = useState<UnifiedReceivableOverview | null>(null);
  const [receivableBaseMonth, setReceivableBaseMonth] = useState(() => todayISO().slice(0, 7));
  const [receivableSpecificDate, setReceivableSpecificDate] = useState('');
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string; type: string }>>([]);
  const [contacts, setContacts] = useState<Array<{ id: number; name: string }>>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'payable' | 'receivable' | 'transaction' | 'invoice'>('all');
  const [togglingRule, setTogglingRule] = useState(false);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [contactId, setContactId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [status, setStatus] = useState('pending');
  const [recurrence, setRecurrence] = useState('none');
  const [notes, setNotes] = useState('');

  // Partial / Full settle modal
  const [settleItem, setSettleItem] = useState<Record<string, unknown> | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleAccountId, setSettleAccountId] = useState('');
  const [settleDate, setSettleDate] = useState(todayISO());
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; source: string } | null>(null);

  const load = async (baseMonthOverride?: string, specificDateOverride?: string) => {
    if (isPayable) {
      const [overview, accs, cats, conts] = await Promise.all([
        apiFetch<UnifiedPayableOverview>('/api/payables/overview'),
        apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
        apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories'),
        apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
      ]);
      setPayableOverview(overview);
      setReceivableOverview(null);
      setItems(overview.items);
      setAccounts(accs);
      setCategories(sortCategoriesAlphabetical(cats.filter((c) => c.type === 'expense')));
      setContacts(sortByNameAlphabetical(conts));
      if (accs[0] && !accountId) setAccountId(String(accs[0].id));
      if (accs[0] && !settleAccountId) setSettleAccountId(String(accs[0].id));
    } else {
      const bm = baseMonthOverride ?? receivableBaseMonth;
      const sd = specificDateOverride ?? receivableSpecificDate;
      const params = new URLSearchParams();
      if (bm) params.set('baseMonth', bm);
      if (sd) params.set('specificDate', sd);
      const [overview, accs, cats, conts] = await Promise.all([
        apiFetch<UnifiedReceivableOverview>(`/api/receivables/overview?${params.toString()}`),
        apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
        apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories'),
        apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
      ]);
      setPayableOverview(null);
      setReceivableOverview(overview);
      setItems(overview.items);
      setAccounts(accs);
      setCategories(sortCategoriesAlphabetical(cats.filter((c) => c.type === 'income')));
      setContacts(sortByNameAlphabetical(conts));
      if (accs[0] && !accountId) setAccountId(String(accs[0].id));
      if (accs[0] && !settleAccountId) setSettleAccountId(String(accs[0].id));
    }
  };

  useEffect(() => {
    setSourceFilter('all');
    setStatusFilter('all');
    void load();
  }, [mode, realtimeTick]);

  const contactMap = new Map(contacts.map((c) => [c.id, c.name]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const filtered = items.filter((i) => {
    if (statusFilter !== 'all' && i.status !== statusFilter) return false;
    if (sourceFilter !== 'all' && i.source !== sourceFilter) return false;
    return true;
  });

  const totalOpenCents = isPayable
    ? payableOverview?.summary.openTotalCents ?? 0
    : receivableOverview?.summary.openTotalCents ?? 0;

  const totalOverdueCents = isPayable
    ? payableOverview?.summary.overdueTotalCents ?? 0
    : receivableOverview?.summary.overdueTotalCents ?? 0;

  const totalSettledCents = isPayable
    ? payableOverview?.summary.paidTotalCents ?? 0
    : receivableOverview?.summary.receivedTotalCents ?? 0;

  const filteredTotalCents = filtered.reduce((sum, i) => sum + Number(i.amountCents || 0), 0);
  const filteredRemainingCents = filtered.reduce((sum, i) => {
    if (i.remainingCents !== undefined) {
      return sum + Number(i.remainingCents || 0);
    }
    const total = Number(i.amountCents || 0);
    const settled = Number((isPayable ? i.paidAmountCents : i.receivedAmountCents) || 0);
    return sum + Math.max(0, total - settled);
  }, 0);

  const handleToggleMonthRule = async () => {
    if (isPayable) {
      if (!payableOverview) return;
      setTogglingRule(true);
      try {
        const next = !payableOverview.currentMonthOnly;
        await apiFetch('/api/payables/rule', {
          method: 'PATCH',
          body: JSON.stringify({ currentMonthOnly: next }),
        });
        notifyToast(
          next ? 'Regra do mês atual ativada' : 'Exibindo todos os meses',
          next
            ? 'Contas a pagar considerando somente itens com vencimento no mês atual.'
            : 'Contas a pagar exibindo compromissos de todos os meses.',
          'success'
        );
        await load();
      } catch (err) {
        notifyToast('Erro', err instanceof Error ? err.message : 'Não foi possível atualizar a regra.', 'error');
      } finally {
        setTogglingRule(false);
      }
      return;
    }

    if (!receivableOverview) return;
    setTogglingRule(true);
    try {
      const next = !receivableOverview.currentMonthOnly;
      await apiFetch('/api/receivables/rule', {
        method: 'PATCH',
        body: JSON.stringify({ currentMonthOnly: next }),
      });
      notifyToast(
        next ? 'Regra do mês base/atual ativada' : 'Exibindo todos os meses',
        next
          ? 'Contas a receber considerando somente valores do mês base/atual.'
          : 'Contas a receber exibindo recebimentos de todos os meses.',
        'success'
      );
      await load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Não foi possível atualizar a regra.', 'error');
    } finally {
      setTogglingRule(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      description: desc,
      amountCents: parseCurrencyToCents(amount),
      ...(isPayable ? { dueDate: date, supplierId: contactId ? Number(contactId) : null } : { expectedDate: date, clientId: contactId ? Number(contactId) : null }),
      accountId: accountId ? Number(accountId) : null,
      categoryId: categoryId ? Number(categoryId) : null,
      status,
      recurrence,
      notes,
    };
    await apiFetch(isPayable ? '/api/payables' : '/api/receivables', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    notifyToast(isPayable ? 'Conta a pagar cadastrada' : 'Conta a receber cadastrada', desc, 'success');
    setCreateOpen(false);
    setDesc('');
    setAmount('');
    void load();
  };

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleItem) return;
    try {
      const source = String(settleItem.source || (isPayable ? 'payable' : 'receivable'));
      if (source === 'transaction') {
        await apiFetch(`/api/transactions/${settleItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            isSettled: true,
            settlementDate: settleDate,
            accountId: Number(settleAccountId),
          }),
        });
        notifyToast(isPayable ? 'Despesa liquidada' : 'Receita liquidada', String(settleItem.description), 'success');
      } else if (source === 'invoice') {
        await apiFetch(`/api/credit-cards/invoices/${settleItem.id}/pay`, {
          method: 'POST',
          body: JSON.stringify({
            accountId: Number(settleAccountId),
            paymentDate: settleDate,
          }),
        });
        notifyToast('Fatura paga', String(settleItem.description), 'success');
      } else {
        const endpoint = isPayable
          ? `/api/payables/${settleItem.id}/pay`
          : `/api/receivables/${settleItem.id}/receive`;
        await apiFetch(endpoint, {
          method: 'POST',
          body: JSON.stringify({
            amountCents: parseCurrencyToCents(settleAmount),
            accountId: Number(settleAccountId),
            ...(isPayable ? { paymentDate: settleDate } : { receivedDate: settleDate }),
          }),
        });
        notifyToast(
          isPayable ? 'Pagamento registrado' : 'Recebimento registrado',
          String(settleItem.description),
          'success'
        );
      }
      setSettleItem(null);
      void load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Erro na operação.', 'error');
    }
  };

  const statusLabels: Record<string, string> = {
    pending: 'Pendente',
    scheduled: 'Agendada',
    overdue: 'Vencida',
    paid: 'Paga',
    received: 'Recebida',
    partial: 'Parcial',
    cancelled: 'Cancelada',
  };

  const sourceLabels: Record<string, string> = {
    payable: 'Conta cadastrada',
    receivable: 'Conta cadastrada',
    transaction: isPayable ? 'Despesa pendente' : 'Receita pendente',
    invoice: 'Fatura de cartão',
  };

  const currentMonthOnly = payableOverview?.currentMonthOnly ?? true;
  const breakdown = payableOverview?.summary.breakdown;
  const otherMonthsDiffCents = Math.max(
    0,
    (payableOverview?.summary.allMonthsOpenTotalCents ?? 0) - totalOpenCents
  );

  const recCurrentMonthOnly = receivableOverview?.currentMonthOnly ?? true;
  const recBreakdown = receivableOverview?.summary.breakdown;
  const isCurrentBaseMonth = receivableOverview
    ? receivableOverview.baseMonth === receivableOverview.currentMonth
    : true;
  const recOtherMonthsDiffCents = Math.max(
    0,
    (receivableOverview?.summary.allMonthsOpenTotalCents ?? 0) - totalOpenCents
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            {isPayable ? 'Contas a Pagar' : 'Contas a Receber'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPayable
              ? 'Soma geral e controle unificado de contas cadastradas, despesas pendentes e faturas de cartão'
              : 'Controle recebimentos previstos de clientes, cobranças e liquidações parciais'}
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" />
          {isPayable ? 'Nova conta a pagar' : 'Nova conta a receber'}
        </Button>
      </div>

      {/* Active Monthly Rule Bar for Contas a Pagar */}
      {isPayable && payableOverview && (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <CalendarCheck
              className={`w-5 h-5 shrink-0 mt-0.5 sm:mt-0 ${
                currentMonthOnly ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
              }`}
            />
            <div>
              <p className="text-xs font-semibold text-[#142B35] dark:text-white">
                {currentMonthOnly
                  ? `Regra ativa: Somente contas a serem pagas dentro do mês atual (${formatMonthLabel(
                      payableOverview.currentMonth
                    )})`
                  : 'Regra mensal desativada: Exibindo contas a pagar de todos os meses'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Aplicada para todos os itens (contas cadastradas, despesas pendentes e faturas de cartão).
                {currentMonthOnly && otherMonthsDiffCents > 0
                  ? ` Em aberto fora do mês atual: ${formatBRL(otherMonthsDiffCents)}.`
                  : ''}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant={currentMonthOnly ? 'primary' : 'secondary'}
            onClick={handleToggleMonthRule}
            disabled={togglingRule}
          >
            {currentMonthOnly ? 'Somente mês atual: Ativo' : 'Ativar regra mês atual'}
          </Button>
        </Card>
      )}

      {/* Active Monthly & Base-Date Rule Bar for Contas a Receber */}
      {!isPayable && receivableOverview && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3">
              <CalendarCheck
                className={`w-5 h-5 shrink-0 mt-0.5 sm:mt-0 ${
                  recCurrentMonthOnly || receivableSpecificDate
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400'
                }`}
              />
              <div>
                <p className="text-xs font-semibold text-[#142B35] dark:text-white">
                  {receivableSpecificDate
                    ? `Regra ativa: Somente valores da data especificada (${formatDateBR(receivableSpecificDate)})`
                    : recCurrentMonthOnly
                    ? isCurrentBaseMonth
                      ? `Regra padrão ativa: Somente contas do mês atual (${formatMonthLabel(receivableOverview.baseMonth)})`
                      : `Regra ativa: Somente valores do mês base (${formatMonthLabel(receivableOverview.baseMonth)})`
                    : 'Regra mensal desativada: Exibindo contas a receber de todos os meses'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Soma de todas as contas cadastradas a receber e receitas pendentes · Data base diária de vencimento:{' '}
                  <strong className="font-mono-tabular text-[#142B35] dark:text-slate-200">
                    {formatDateBR(receivableOverview.today)}
                  </strong>
                  {recCurrentMonthOnly && !receivableSpecificDate && recOtherMonthsDiffCents > 0
                    ? ` · Em aberto fora do mês base: ${formatBRL(recOtherMonthsDiffCents)}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Mês base:</span>
                <input
                  type="month"
                  value={receivableBaseMonth}
                  onChange={(e) => {
                    const nextMonth = e.target.value;
                    setReceivableBaseMonth(nextMonth);
                    if (receivableSpecificDate) {
                      setReceivableSpecificDate('');
                      void load(nextMonth, '');
                    } else {
                      void load(nextMonth, '');
                    }
                  }}
                  className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121C22] text-[#303A40] dark:text-slate-100"
                />
                {!isCurrentBaseMonth && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const cm = receivableOverview.currentMonth;
                      setReceivableBaseMonth(cm);
                      setReceivableSpecificDate('');
                      void load(cm, '');
                    }}
                  >
                    Mês atual
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Data específica:</span>
                <input
                  type="date"
                  value={receivableSpecificDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setReceivableSpecificDate(nextDate);
                    if (nextDate) {
                      const monthOfDate = nextDate.slice(0, 7);
                      setReceivableBaseMonth(monthOfDate);
                      void load(monthOfDate, nextDate);
                    } else {
                      void load(receivableBaseMonth, '');
                    }
                  }}
                  className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121C22] text-[#303A40] dark:text-slate-100"
                />
                {receivableSpecificDate && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setReceivableSpecificDate('');
                      void load(receivableBaseMonth, '');
                    }}
                  >
                    Limpar data
                  </Button>
                )}
              </div>

              <Button
                size="sm"
                variant={recCurrentMonthOnly ? 'primary' : 'secondary'}
                onClick={handleToggleMonthRule}
                disabled={togglingRule}
              >
                {recCurrentMonthOnly ? 'Somente mês base/atual: Ativo' : 'Ativar regra mês atual'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPayable
              ? currentMonthOnly
                ? 'Soma geral em aberto (mês atual)'
                : 'Soma geral em aberto (todos os meses)'
              : receivableSpecificDate
              ? 'Soma geral a receber (data especificada)'
              : recCurrentMonthOnly
              ? isCurrentBaseMonth
                ? 'Soma geral a receber (mês atual)'
                : 'Soma geral a receber (mês base)'
              : 'Soma geral a receber (todos os meses)'}
          </span>
          <p
            className={`text-xl font-display font-bold font-mono-tabular mt-1.5 ${
              isPayable ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {formatBRL(totalOpenCents)}
          </p>
          {isPayable && breakdown && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
              Contas: {formatBRL(breakdown.billsCents)} · Despesas: {formatBRL(breakdown.pendingTxCents)} · Faturas:{' '}
              {formatBRL(breakdown.invoicesCents)}
            </p>
          )}
          {!isPayable && recBreakdown && receivableOverview && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
              Cadastradas: {formatBRL(recBreakdown.billsCents)} · Receitas pendentes:{' '}
              {formatBRL(recBreakdown.pendingTxCents)} · Geral todos os meses:{' '}
              {formatBRL(receivableOverview.summary.allMonthsOpenTotalCents)}
            </p>
          )}
        </Card>
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPayable
              ? currentMonthOnly
                ? 'Soma vencida (mês atual)'
                : 'Soma vencida'
              : receivableOverview
              ? `Soma vencida (base diária ${formatDateBR(receivableOverview.today)})`
              : 'Soma vencida'}
          </span>
          <p className="text-xl font-display font-bold font-mono-tabular mt-1.5 text-amber-600 dark:text-amber-400">
            {formatBRL(totalOverdueCents)}
          </p>
          {isPayable && payableOverview && (
            <p className="text-[11px] text-slate-400 mt-1.5">
              {payableOverview.summary.openCount}{' '}
              {payableOverview.summary.openCount === 1 ? 'item em aberto' : 'itens em aberto'}
            </p>
          )}
          {!isPayable && receivableOverview && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
              {receivableOverview.summary.overdueCount} vencida(s) no filtro · Acumulado vencido até hoje:{' '}
              {formatBRL(receivableOverview.summary.allOverdueToDateCents)}
            </p>
          )}
        </Card>
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPayable
              ? currentMonthOnly
                ? 'Total já pago (mês atual)'
                : 'Total já pago'
              : recCurrentMonthOnly
              ? 'Total já recebido (mês base)'
              : 'Total já recebido'}
          </span>
          <p className="text-xl font-display font-bold font-mono-tabular mt-1.5 text-[#142B35] dark:text-white">
            {formatBRL(totalSettledCents)}
          </p>
          {!isPayable && receivableOverview && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 font-mono-tabular">
              {receivableOverview.summary.registeredCount} conta(s) cadastrada(s) · Soma cadastrada:{' '}
              {formatBRL(receivableOverview.summary.registeredTotalCents)}
            </p>
          )}
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg w-fit">
          {[
            { id: 'all', label: 'Todas' },
            { id: 'pending', label: 'Pendentes' },
            { id: 'scheduled', label: 'Agendadas' },
            { id: 'overdue', label: 'Vencidas' },
            { id: 'partial', label: 'Parciais' },
            { id: isPayable ? 'paid' : 'received', label: isPayable ? 'Pagas' : 'Recebidas' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {isPayable ? (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E] text-[#142B35] dark:text-slate-200"
          >
            <option value="all">Todos os itens (Contas, Despesas e Faturas)</option>
            <option value="payable">Somente contas cadastradas</option>
            <option value="transaction">Somente despesas pendentes</option>
            <option value="invoice">Somente faturas de cartão</option>
          </select>
        ) : (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E] text-[#142B35] dark:text-slate-200"
          >
            <option value="all">Todos os itens (Contas cadastradas e Receitas)</option>
            <option value="receivable">Somente contas cadastradas a receber</option>
            <option value="transaction">Somente receitas pendentes</option>
          </select>
        )}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <th className="px-5 py-3 font-medium">{isPayable ? 'Vencimento' : 'Data prevista'}</th>
                <th className="px-5 py-3 font-medium">Descrição</th>
                <th className="px-5 py-3 font-medium">{isPayable ? 'Fornecedor' : 'Cliente'}</th>
                <th className="px-5 py-3 font-medium">Categoria</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium text-right">Valor total</th>
                <th className="px-5 py-3 font-medium text-right">Restante</th>
                <th className="px-5 py-3 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((item) => {
                const total = Number(item.amountCents);
                const settled = Number((isPayable ? item.paidAmountCents : item.receivedAmountCents) || 0);
                const remaining =
                  item.remainingCents !== undefined
                    ? Number(item.remainingCents)
                    : Math.max(0, total - settled);
                const done =
                  item.status === 'paid' ||
                  item.status === 'received' ||
                  item.status === 'cancelled' ||
                  remaining <= 0;
                const contactKey = isPayable ? item.supplierId : item.clientId;
                const itemSource = String(item.source || (isPayable ? 'payable' : 'receivable'));
                const rowKey = String(item.rowKey || item.id);

                const dueOrExpectedStr = String(isPayable ? item.dueDate : item.expectedDate);
                const dueStatus = !done
                  ? classifyLaunchDueStatus({
                      isSettled: false,
                      dueDate: dueOrExpectedStr,
                      today: localTodayISO(),
                    })
                  : null;
                const displayStatusLabel = done
                  ? statusLabels[String(item.status)] || String(item.status)
                  : item.status === 'partial' && dueStatus
                  ? `Parcial · ${dueStatus.label}`
                  : dueStatus?.label || statusLabels[String(item.status)] || String(item.status);
                const statusColorCls = done
                  ? item.status === 'cancelled'
                    ? 'text-slate-400 font-medium'
                    : 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : dueStatus?.code === 'overdue'
                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                  : dueStatus?.code === 'due_today'
                  ? 'text-amber-700 dark:text-amber-300 font-semibold'
                  : dueStatus?.code === 'due_soon'
                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                  : 'text-sky-700 dark:text-sky-400 font-medium';

                return (
                  <tr key={rowKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                      {formatDateBR(dueOrExpectedStr)}
                    </td>
                    <td className="px-5 py-3">
                      <p className="font-medium text-[#142B35] dark:text-white">{String(item.description)}</p>
                      <p className="text-[11px] text-slate-400">
                        {sourceLabels[itemSource] || (isPayable ? 'Conta a pagar' : 'Conta a receber')}
                      </p>
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {contactKey ? contactMap.get(Number(contactKey)) || '—' : '—'}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {item.categoryId ? catMap.get(Number(item.categoryId)) || '—' : '—'}
                    </td>
                    <td className="px-5 py-3 text-xs whitespace-nowrap">
                      <span className={statusColorCls}>{displayStatusLabel}</span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono-tabular">{formatBRL(total)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular font-semibold">{formatBRL(remaining)}</td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        {!done && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setSettleItem(item);
                              setSettleAmount((remaining / 100).toFixed(2).replace('.', ','));
                              if (item.accountId) setSettleAccountId(String(item.accountId));
                            }}
                          >
                            <Check className="w-3.5 h-3.5" />
                            {isPayable ? 'Pagar' : 'Receber'}
                          </Button>
                        )}
                        {(!isPayable || itemSource !== 'invoice') && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({ id: Number(item.id), source: itemSource })}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                            title="Excluir"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-xs text-slate-400">
                    {isPayable && currentMonthOnly
                      ? 'Nenhum item a pagar encontrado para o mês atual.'
                      : !isPayable && receivableSpecificDate
                      ? 'Nenhuma conta a receber encontrada na data especificada.'
                      : !isPayable && recCurrentMonthOnly
                      ? 'Nenhum item a receber encontrado para o mês base selecionado.'
                      : 'Nenhum registro encontrado.'}
                  </td>
                </tr>
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-xs font-semibold">
                  <td colSpan={5} className="px-5 py-3.5 text-[#142B35] dark:text-white">
                    Soma Geral ({filtered.length} {filtered.length === 1 ? 'item' : 'itens'})
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono-tabular text-[#142B35] dark:text-white">
                    {formatBRL(filteredTotalCents)}
                  </td>
                  <td
                    className={`px-5 py-3.5 text-right font-mono-tabular font-bold ${
                      isPayable ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatBRL(filteredRemainingCents)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={isPayable ? 'Nova Conta a Pagar' : 'Nova Conta a Receber'}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Descrição</label>
              <input required value={desc} onChange={(e) => setDesc(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Valor (R$)</label>
              <input required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" className={`${inputCls} font-mono-tabular`} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>{isPayable ? 'Vencimento' : 'Data prevista'}</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>{isPayable ? 'Fornecedor' : 'Cliente'}</label>
              <select value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputCls}>
                <option value="">Opcional</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Categoria</label>
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputCls}>
                <option value="">Opcional</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>{isPayable ? 'Conta de pagamento' : 'Conta de recebimento'}</label>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                <option value="">Definir depois</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
                <option value="pending">Pendente</option>
                <option value="scheduled">Agendada</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Recorrência</label>
              <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)} className={inputCls}>
                <option value="none">Única</option>
                <option value="monthly">Mensal</option>
                <option value="yearly">Anual</option>
              </select>
            </div>
          </div>
          <div>
            <label className={labelCls}>Observações</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">Salvar</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={settleItem !== null}
        onClose={() => setSettleItem(null)}
        title={isPayable ? 'Registrar Pagamento (Total ou Parcial)' : 'Registrar Recebimento (Total ou Parcial)'}
      >
        {settleItem && (
          <form onSubmit={handleSettle} className="space-y-4">
            <p className="text-sm font-medium text-[#142B35] dark:text-white">{String(settleItem.description)}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Valor a {isPayable ? 'pagar' : 'receber'} (R$)</label>
                <input
                  required
                  value={settleAmount}
                  disabled={settleItem.source === 'transaction' || settleItem.source === 'invoice'}
                  onChange={(e) => setSettleAmount(e.target.value)}
                  className={`${inputCls} font-mono-tabular disabled:opacity-70`}
                />
              </div>
              <div>
                <label className={labelCls}>Data</label>
                <input type="date" value={settleDate} onChange={(e) => setSettleDate(e.target.value)} className={inputCls} />
              </div>
            </div>
            <div>
              <label className={labelCls}>Conta bancária</label>
              <select required value={settleAccountId} onChange={(e) => setSettleAccountId(e.target.value)} className={inputCls}>
                <option value="">Selecione</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setSettleItem(null)}>
                Cancelar
              </Button>
              <Button type="submit">Confirmar {isPayable ? 'pagamento' : 'recebimento'}</Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        message="Você realmente deseja excluir este lançamento?"
        onConfirm={async () => {
          if (deleteTarget === null) return;
          const url =
            deleteTarget.source === 'transaction'
              ? `/api/transactions/${deleteTarget.id}`
              : `${isPayable ? '/api/payables' : '/api/receivables'}/${deleteTarget.id}`;
          await apiFetch(url, { method: 'DELETE' });
          setDeleteTarget(null);
          notifyToast('Registro excluído', undefined, 'success');
          void load();
        }}
      />
    </div>
  );
}
