import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  CreditCard,
  Edit3,
  Landmark,
  Receipt,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  centsToInputString,
  formatBRL,
  formatDateBR,
  localTodayISO,
  parseCurrencyToCents,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export type OverdueSource = 'payable' | 'transaction' | 'invoice' | 'receivable';

export interface OverdueBillItem {
  rowKey: string;
  id: number;
  source: OverdueSource;
  direction: 'outflow' | 'inflow';
  typeLabel: string;
  txType?: string;
  description: string;
  dueDate: string;
  daysOverdue: number;
  totalCents: number;
  settledCents: number;
  remainingCents: number;
  status: string;
  accountId: number | null;
  accountName: string;
  creditCardId?: number | null;
  categoryId: number | null;
  subcategoryId: number | null;
  costCenterId: number | null;
  contactId: number | null;
  paymentMethodId: number | null;
  documentNumber: string | null;
  notes: string | null;
}

export interface OverdueHubSettledTx {
  id: number;
  type: string;
  description: string;
  amountCents: number;
  dueDate: string;
  settlementDate: string;
  accountId: number;
  accountName: string;
  categoryId: number | null;
  subcategoryId: number | null;
  contactId: number | null;
  paymentMethodId: number | null;
  documentNumber: string | null;
  notes: string | null;
}

interface OverdueOverviewResponse {
  today: string;
  items: OverdueBillItem[];
  summary: {
    overdueAllCents: number;
    overdueOutflowsCents: number;
    overdueInflowsCents: number;
    overdueCount: number;
    overdueOutflowsCount: number;
    overdueInflowsCount: number;
    breakdown: {
      payablesCents: number;
      payablesCount: number;
      expenseTxCents: number;
      expenseTxCount: number;
      invoicesCents: number;
      invoicesCount: number;
      receivablesCents: number;
      receivablesCount: number;
      incomeTxCents: number;
      incomeTxCount: number;
    };
    totalsByAccount: Array<{
      accountId: number | null;
      accountName: string;
      outflowsCents: number;
      inflowsCents: number;
      count: number;
    }>;
    overdueHubPayments: {
      paidOutflowsCents: number;
      receivedInflowsCents: number;
      totalSettledAllCents: number;
      paidCount: number;
      receivedCount: number;
      totalCount: number;
      byAccount: Array<{
        accountId: number;
        accountName: string;
        paidOutflowsCents: number;
        receivedInflowsCents: number;
        count: number;
      }>;
      history: OverdueHubSettledTx[];
    };
  };
}

interface AccountOption {
  id: number;
  name: string;
  currentBalanceCents?: number;
}

interface SubcategoryOption {
  id: number;
  name: string;
}

interface CategoryOption {
  id: number;
  name: string;
  type: string;
  subcategories?: SubcategoryOption[];
}

interface ContactOption {
  id: number;
  name: string;
}

interface CostCenterOption {
  id: number;
  name: string;
}

interface PaymentMethodOption {
  id: number;
  name: string;
}

export function OverdueBillsView({
  onEditTx,
  onNavigate,
}: {
  onEditTx?: (tx: Record<string, unknown>) => void;
  onNavigate?: (tab: string) => void;
}) {
  const { realtimeTick, notifyToast } = useAuth();

  const [overview, setOverview] = useState<OverdueOverviewResponse | null>(null);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenterOption[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([]);
  const [loading, setLoading] = useState(true);

  // View & filter states
  const [activeViewTab, setActiveViewTab] = useState<'overdue' | 'payments'>('overdue');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<
    'all' | 'payable' | 'expense_tx' | 'invoice' | 'receivable' | 'income_tx'
  >('all');
  const [accountFilter, setAccountFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'days_desc' | 'amount_desc' | 'date_desc'>('days_desc');

  // Quick 1-click processing tracker
  const [quickSettlingKey, setQuickSettlingKey] = useState<string | null>(null);

  // Comprehensive Action Menu Modal (Pagamento / Edição / Exclusão)
  const [selectedItem, setSelectedItem] = useState<OverdueBillItem | null>(null);
  const [menuTab, setMenuTab] = useState<'pay' | 'edit' | 'delete'>('pay');
  const [savingAction, setSavingAction] = useState(false);

  // Payment form inside menu
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payDate, setPayDate] = useState(localTodayISO());
  const [payMethodId, setPayMethodId] = useState('');
  const [payDocNumber, setPayDocNumber] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // Edit form inside menu
  const [editDesc, setEditDesc] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editAccountId, setEditAccountId] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editSubcategoryId, setEditSubcategoryId] = useState('');
  const [editCostCenterId, setEditCostCenterId] = useState('');
  const [editContactId, setEditContactId] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Confirm delete dialog (for quick row delete or realized payment delete)
  const [confirmDelete, setConfirmDelete] = useState<{
    id: number;
    source: OverdueSource;
    description: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const today = localTodayISO();
      const [ov, accs, cats, conts, ccs, pms] = await Promise.all([
        apiFetch<OverdueOverviewResponse>(`/api/overdue-bills?today=${encodeURIComponent(today)}`),
        apiFetch<AccountOption[]>('/api/accounts'),
        apiFetch<CategoryOption[]>('/api/categories'),
        apiFetch<ContactOption[]>('/api/contacts'),
        apiFetch<CostCenterOption[]>('/api/cost-centers'),
        apiFetch<PaymentMethodOption[]>('/api/payment-methods'),
      ]);
      setOverview(ov);
      setAccounts(sortByNameAlphabetical(accs));
      setCategories(sortCategoriesAlphabetical(cats));
      setContacts(sortByNameAlphabetical(conts));
      setCostCenters(sortByNameAlphabetical(ccs));
      setPaymentMethods(sortByNameAlphabetical(pms));
    } catch (e) {
      notifyToast(
        'Erro ao carregar contas vencidas',
        e instanceof Error ? e.message : 'Tente novamente.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [realtimeTick]);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const contactMap = useMemo(() => new Map(contacts.map((c) => [c.id, c.name])), [contacts]);
  const paymentMethodMap = useMemo(
    () => new Map(paymentMethods.map((pm) => [pm.id, pm.name])),
    [paymentMethods]
  );

  const openActionMenu = (item: OverdueBillItem, initialTab: 'pay' | 'edit' | 'delete' = 'pay') => {
    setSelectedItem(item);
    setMenuTab(initialTab);

    const defaultAccId = item.accountId
      ? String(item.accountId)
      : accounts[0]
      ? String(accounts[0].id)
      : '';

    // Pre-fill payment fields
    setPayAmount(centsToInputString(item.remainingCents));
    setPayAccountId(defaultAccId);
    setPayDate(localTodayISO());
    setPayMethodId(item.paymentMethodId ? String(item.paymentMethodId) : '');
    setPayDocNumber('');
    setPayNotes(item.notes || '');

    // Pre-fill edit fields
    setEditDesc(item.description);
    setEditAmount(centsToInputString(item.totalCents));
    setEditDueDate(item.dueDate);
    setEditAccountId(item.accountId ? String(item.accountId) : '');
    setEditCategoryId(item.categoryId ? String(item.categoryId) : '');
    setEditSubcategoryId(item.subcategoryId ? String(item.subcategoryId) : '');
    setEditCostCenterId(item.costCenterId ? String(item.costCenterId) : '');
    setEditContactId(item.contactId ? String(item.contactId) : '');
    setEditNotes(item.notes || '');
  };

  const handleQuickMarkPaid = async (item: OverdueBillItem) => {
    const targetAccountId = item.accountId || accounts[0]?.id;
    if (!targetAccountId) {
      openActionMenu(item, 'pay');
      notifyToast(
        'Selecione a conta bancária',
        'Informe a conta utilizada para registrar o pagamento.',
        'warning'
      );
      return;
    }
    setQuickSettlingKey(item.rowKey);
    try {
      await apiFetch('/api/overdue-bills/pay', {
        method: 'POST',
        body: JSON.stringify({
          source: item.source,
          id: item.id,
          accountId: targetAccountId,
          amountCents: item.remainingCents,
          paymentDate: localTodayISO(),
        }),
      });
      notifyToast(
        item.direction === 'inflow' ? 'Marcado como recebido' : 'Marcado como pago',
        `${item.description} (${formatBRL(item.remainingCents)}) totalizado no sistema.`,
        'success'
      );
      await load();
    } catch (e) {
      notifyToast('Erro ao registrar pagamento', e instanceof Error ? e.message : '', 'error');
    } finally {
      setQuickSettlingKey(null);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;

    const amountCents = parseCurrencyToCents(payAmount);
    const accountId = Number(payAccountId);
    if (!accountId) {
      notifyToast('Conta obrigatória', 'Selecione a conta bancária do pagamento.', 'warning');
      return;
    }
    if (amountCents <= 0 || amountCents > selectedItem.remainingCents) {
      notifyToast(
        'Valor inválido',
        `Informe um valor entre R$ 0,01 e ${formatBRL(selectedItem.remainingCents)}.`,
        'warning'
      );
      return;
    }

    setSavingAction(true);
    try {
      await apiFetch('/api/overdue-bills/pay', {
        method: 'POST',
        body: JSON.stringify({
          source: selectedItem.source,
          id: selectedItem.id,
          accountId,
          amountCents,
          paymentDate: payDate || localTodayISO(),
          paymentMethodId: payMethodId ? Number(payMethodId) : null,
          documentNumber: payDocNumber.trim() || null,
          notes: payNotes.trim() || null,
        }),
      });
      notifyToast(
        selectedItem.direction === 'inflow'
          ? 'Recebimento registrado'
          : 'Pagamento registrado e totalizado',
        `${selectedItem.description} · ${formatBRL(amountCents)}`,
        'success'
      );
      setSelectedItem(null);
      await load();
    } catch (err) {
      notifyToast('Erro no pagamento', err instanceof Error ? err.message : '', 'error');
    } finally {
      setSavingAction(false);
    }
  };

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;

    const amountCents = parseCurrencyToCents(editAmount);
    if (!editDesc.trim() || amountCents <= 0 || !editDueDate) {
      notifyToast('Dados incompletos', 'Preencha descrição, valor e data de vencimento.', 'warning');
      return;
    }

    setSavingAction(true);
    try {
      if (selectedItem.source === 'payable') {
        await apiFetch(`/api/payables/${selectedItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            description: editDesc.trim(),
            amountCents,
            dueDate: editDueDate,
            accountId: editAccountId ? Number(editAccountId) : null,
            categoryId: editCategoryId ? Number(editCategoryId) : null,
            subcategoryId: editSubcategoryId ? Number(editSubcategoryId) : null,
            costCenterId: editCostCenterId ? Number(editCostCenterId) : null,
            supplierId: editContactId ? Number(editContactId) : null,
            notes: editNotes.trim() || null,
          }),
        });
      } else if (selectedItem.source === 'receivable') {
        await apiFetch(`/api/receivables/${selectedItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            description: editDesc.trim(),
            amountCents,
            expectedDate: editDueDate,
            accountId: editAccountId ? Number(editAccountId) : null,
            categoryId: editCategoryId ? Number(editCategoryId) : null,
            subcategoryId: editSubcategoryId ? Number(editSubcategoryId) : null,
            costCenterId: editCostCenterId ? Number(editCostCenterId) : null,
            clientId: editContactId ? Number(editContactId) : null,
            notes: editNotes.trim() || null,
          }),
        });
      } else if (selectedItem.source === 'transaction') {
        if (!editAccountId) {
          notifyToast('Conta obrigatória', 'Selecione uma conta bancária.', 'warning');
          setSavingAction(false);
          return;
        }
        await apiFetch(`/api/transactions/${selectedItem.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            description: editDesc.trim(),
            amountCents,
            dueDate: editDueDate,
            accountId: Number(editAccountId),
            categoryId: editCategoryId ? Number(editCategoryId) : null,
            subcategoryId: editSubcategoryId ? Number(editSubcategoryId) : null,
            costCenterId: editCostCenterId ? Number(editCostCenterId) : null,
            contactId: editContactId ? Number(editContactId) : null,
            notes: editNotes.trim() || null,
          }),
        });
      }
      notifyToast('Registro atualizado', editDesc.trim(), 'success');
      setSelectedItem(null);
      await load();
    } catch (err) {
      notifyToast('Erro ao editar', err instanceof Error ? err.message : '', 'error');
    } finally {
      setSavingAction(false);
    }
  };

  const executeDelete = async (target: { id: number; source: OverdueSource; description: string }) => {
    setDeleting(true);
    try {
      if (target.source === 'payable') {
        await apiFetch(`/api/payables/${target.id}`, { method: 'DELETE' });
      } else if (target.source === 'receivable') {
        await apiFetch(`/api/receivables/${target.id}`, { method: 'DELETE' });
      } else if (target.source === 'transaction') {
        await apiFetch(`/api/transactions/${target.id}`, { method: 'DELETE' });
      }
      notifyToast('Registro excluído', target.description, 'success');
      setConfirmDelete(null);
      setSelectedItem(null);
      await load();
    } catch (err) {
      notifyToast('Erro ao excluir', err instanceof Error ? err.message : '', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const filteredItems = useMemo(() => {
    const rawItems = overview?.items || [];
    const q = searchQuery.trim().toLowerCase();

    const filtered = rawItems.filter((item) => {
      if (typeFilter === 'payable' && item.source !== 'payable') return false;
      if (
        typeFilter === 'expense_tx' &&
        !(item.source === 'transaction' && item.direction === 'outflow')
      ) {
        return false;
      }
      if (typeFilter === 'invoice' && item.source !== 'invoice') return false;
      if (typeFilter === 'receivable' && item.source !== 'receivable') return false;
      if (
        typeFilter === 'income_tx' &&
        !(item.source === 'transaction' && item.direction === 'inflow')
      ) {
        return false;
      }

      if (accountFilter === 'none' && item.accountId !== null) return false;
      if (accountFilter !== 'all' && accountFilter !== 'none') {
        if (String(item.accountId || '') !== accountFilter) return false;
      }

      if (q) {
        const contactName = item.contactId ? (contactMap.get(item.contactId) || '').toLowerCase() : '';
        const catName = item.categoryId ? (categoryMap.get(item.categoryId) || '').toLowerCase() : '';
        const hay = `${item.description} ${item.accountName} ${item.typeLabel} ${contactName} ${catName} ${
          item.documentNumber || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'amount_desc') {
        return b.remainingCents - a.remainingCents || b.daysOverdue - a.daysOverdue;
      }
      if (sortBy === 'date_desc') {
        return b.dueDate.localeCompare(a.dueDate) || b.remainingCents - a.remainingCents;
      }
      return b.daysOverdue - a.daysOverdue || b.remainingCents - a.remainingCents;
    });
  }, [overview, searchQuery, typeFilter, accountFilter, sortBy, contactMap, categoryMap]);

  const filteredOutflowsCents = useMemo(
    () => filteredItems.filter((i) => i.direction === 'outflow').reduce((s, i) => s + i.remainingCents, 0),
    [filteredItems]
  );
  const filteredInflowsCents = useMemo(
    () => filteredItems.filter((i) => i.direction === 'inflow').reduce((s, i) => s + i.remainingCents, 0),
    [filteredItems]
  );

  const filteredPaymentsHistory = useMemo(() => {
    const history = overview?.summary.overdueHubPayments.history || [];
    const q = searchQuery.trim().toLowerCase();
    return history.filter((tx) => {
      if (accountFilter !== 'all' && accountFilter !== 'none') {
        if (String(tx.accountId) !== accountFilter) return false;
      }
      if (q) {
        const contactName = tx.contactId ? (contactMap.get(tx.contactId) || '').toLowerCase() : '';
        const hay = `${tx.description} ${tx.accountName} ${tx.documentNumber || ''} ${contactName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview, searchQuery, accountFilter, contactMap]);

  const summary = overview?.summary;
  const hubPayments = summary?.overdueHubPayments;

  const editCategoriesForDirection = useMemo(() => {
    if (!selectedItem) return categories;
    const wantedType = selectedItem.direction === 'inflow' ? 'income' : 'expense';
    return categories.filter((c) => c.type === wantedType);
  }, [categories, selectedItem]);

  const selectedEditCategory = useMemo(
    () => editCategoriesForDirection.find((c) => String(c.id) === editCategoryId) || null,
    [editCategoriesForDirection, editCategoryId]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Contas Vencidas
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Painel unificado de todas as contas, despesas, faturas de cartão e recebíveis vencidos em todas as contas · Referência:{' '}
            <span className="font-mono-tabular font-medium text-[#142B35] dark:text-slate-200">
              {overview ? formatDateBR(overview.today) : 'Hoje'}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setActiveViewTab('overdue')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeViewTab === 'overdue'
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#142B35]'
            }`}
          >
            Vencidas em aberto ({summary?.overdueCount ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveViewTab('payments')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeViewTab === 'payments'
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#142B35]'
            }`}
          >
            Pagamentos realizados ({hubPayments?.totalCount ?? 0})
          </button>
        </div>
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Vencido a Pagar
            </span>
            <ArrowDownCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          </div>
          <p className="text-xl font-display font-bold font-mono-tabular text-rose-600 dark:text-rose-400 mt-1.5">
            {formatBRL(summary?.overdueOutflowsCents ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {summary?.overdueOutflowsCount ?? 0} compromisso(s) · Contas {formatBRL(summary?.breakdown.payablesCents ?? 0)} · Despesas{' '}
            {formatBRL(summary?.breakdown.expenseTxCents ?? 0)} · Faturas {formatBRL(summary?.breakdown.invoicesCents ?? 0)}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Vencido a Receber
            </span>
            <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <p className="text-xl font-display font-bold font-mono-tabular text-amber-600 dark:text-amber-400 mt-1.5">
            {formatBRL(summary?.overdueInflowsCents ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {summary?.overdueInflowsCount ?? 0} título(s) · Contas {formatBRL(summary?.breakdown.receivablesCents ?? 0)} · Receitas{' '}
            {formatBRL(summary?.breakdown.incomeTxCents ?? 0)}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Pagamentos Realizados (Totalizado)
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-xl font-display font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatBRL(hubPayments?.paidOutflowsCents ?? 0)}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {hubPayments?.paidCount ?? 0} pago(s) · Recebido aqui: {formatBRL(hubPayments?.receivedInflowsCents ?? 0)} ({hubPayments?.receivedCount ?? 0})
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Contas Envolvidas
            </span>
            <Landmark className="w-4 h-4 text-[#142B35] dark:text-[#D6B45B]" />
          </div>
          <p className="text-xl font-display font-bold font-mono-tabular text-[#142B35] dark:text-white mt-1.5">
            {summary?.totalsByAccount.length ?? 0}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">
            {summary && summary.totalsByAccount.length > 0
              ? `Maior volume: ${summary.totalsByAccount[0].accountName}`
              : 'Nenhuma conta com pendência vencida'}
          </p>
        </Card>
      </div>

      {/* Filters Toolbar */}
      <Card className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar descrição, conta, contato ou doc..."
              className={`${inputCls} pl-9`}
            />
          </div>

          {activeViewTab === 'overdue' && (
            <select
              value={typeFilter}
              onChange={(e) =>
                setTypeFilter(
                  e.target.value as
                    | 'all'
                    | 'payable'
                    | 'expense_tx'
                    | 'invoice'
                    | 'receivable'
                    | 'income_tx'
                )
              }
              className={inputCls}
            >
              <option value="all">Todos os tipos vencidos</option>
              <option value="payable">Contas a Pagar</option>
              <option value="expense_tx">Despesas Pendentes</option>
              <option value="invoice">Faturas de Cartão</option>
              <option value="receivable">Contas a Receber</option>
              <option value="income_tx">Receitas Pendentes</option>
            </select>
          )}

          <select
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className={inputCls}
          >
            <option value="all">Todas as contas bancárias</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={String(acc.id)}>
                {acc.name}
              </option>
            ))}
            {activeViewTab === 'overdue' && <option value="none">Sem conta vinculada</option>}
          </select>

          {activeViewTab === 'overdue' ? (
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'days_desc' | 'amount_desc' | 'date_desc')}
              className={inputCls}
            >
              <option value="days_desc">Ordenar: Mais dias em atraso</option>
              <option value="amount_desc">Ordenar: Maior valor em aberto</option>
              <option value="date_desc">Ordenar: Vencimento mais recente</option>
            </select>
          ) : (
            <div className="flex items-center justify-end text-xs text-slate-500 dark:text-slate-400">
              Soma filtrada:{' '}
              <strong className="ml-1.5 font-mono-tabular text-emerald-600 dark:text-emerald-400">
                {formatBRL(
                  filteredPaymentsHistory.reduce((s, t) => s + t.amountCents, 0)
                )}
              </strong>
            </div>
          )}
        </div>
      </Card>

      {/* Main Content */}
      {activeViewTab === 'overdue' ? (
        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              Clique em qualquer conta vencida para marcar como paga ou abrir o menu completo de pagamento, edição e exclusão.
            </div>
            <div className="flex items-center gap-4 text-xs font-mono-tabular">
              <span className="text-rose-600 dark:text-rose-400">
                A pagar filtrado: <strong>{formatBRL(filteredOutflowsCents)}</strong>
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                A receber filtrado: <strong>{formatBRL(filteredInflowsCents)}</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500 bg-slate-50/70 dark:bg-slate-800/30">
                  <th className="py-3 px-4 font-medium">Descrição / Contato</th>
                  <th className="py-3 px-4 font-medium">Tipo</th>
                  <th className="py-3 px-4 font-medium">Conta Bancária</th>
                  <th className="py-3 px-4 font-medium">Vencimento / Atraso</th>
                  <th className="py-3 px-4 font-medium text-right">Em Aberto</th>
                  <th className="py-3 px-4 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {loading && !overview ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                      Carregando contas vencidas...
                    </td>
                  </tr>
                ) : filteredItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center">
                      <div className="max-w-sm mx-auto space-y-2">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
                        <p className="text-sm font-medium text-[#142B35] dark:text-white">
                          Nenhuma conta vencida encontrada
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Todas as contas vencidas para os filtros atuais já estão quitadas ou não existem pendências vencidas.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredItems.map((item) => {
                    const isOutflow = item.direction === 'outflow';
                    const contactName = item.contactId ? contactMap.get(item.contactId) : null;
                    const categoryName = item.categoryId ? categoryMap.get(item.categoryId) : null;
                    const isSettlingNow = quickSettlingKey === item.rowKey;

                    return (
                      <tr
                        key={item.rowKey}
                        onClick={() => openActionMenu(item, 'pay')}
                        className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-start gap-2.5">
                            <div className="mt-0.5 shrink-0">
                              {item.source === 'invoice' ? (
                                <CreditCard className="w-4 h-4 text-[#D6B45B]" />
                              ) : isOutflow ? (
                                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                              ) : (
                                <ArrowUpCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[#142B35] dark:text-white truncate">
                                {item.description}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {contactName || 'Sem contato'}
                                {categoryName ? ` · ${categoryName}` : ''}
                                {item.documentNumber ? ` · Doc ${item.documentNumber}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          <span>{item.typeLabel}</span>
                          {item.settledCents > 0 && (
                            <span className="block text-[11px] text-amber-600 dark:text-amber-400">
                              Parcial ({formatBRL(item.settledCents)} pago)
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {item.accountName}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="block text-xs font-mono-tabular text-[#142B35] dark:text-slate-200">
                            {formatDateBR(item.dueDate)}
                          </span>
                          <span className="block text-[11px] font-medium text-rose-600 dark:text-rose-400">
                            Vencido há {item.daysOverdue} {item.daysOverdue === 1 ? 'dia' : 'dias'}
                          </span>
                        </td>

                        <td
                          className={`py-3 px-4 text-right font-semibold font-mono-tabular whitespace-nowrap ${
                            isOutflow
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {formatBRL(item.remainingCents)}
                        </td>

                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={isSettlingNow}
                              onClick={() => handleQuickMarkPaid(item)}
                              title={
                                isOutflow
                                  ? 'Marcar como pago imediatamente'
                                  : 'Marcar como recebido imediatamente'
                              }
                            >
                              <Check className="w-3.5 h-3.5" />
                              {isSettlingNow
                                ? 'Baixando...'
                                : isOutflow
                                ? 'Marcar pago'
                                : 'Receber'}
                            </Button>
                            <button
                              type="button"
                              onClick={() => openActionMenu(item, 'pay')}
                              title="Abrir menu completo (pagamento, edição e exclusão)"
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                            {item.source !== 'invoice' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openActionMenu(item, 'edit')}
                                  title="Editar registro"
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmDelete({
                                      id: item.id,
                                      source: item.source,
                                      description: item.description,
                                    })
                                  }
                                  title="Excluir registro"
                                  className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Totals by account for payments done via Contas Vencidas */}
          {hubPayments && hubPayments.byAccount.length > 0 && (
            <Card className="p-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
                  Totalização por Conta Bancária (Pagamentos em Contas Vencidas)
                </h2>
                <span className="text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                  Total geral movimentado:{' '}
                  <strong className="text-[#142B35] dark:text-white">
                    {formatBRL(hubPayments.totalSettledAllCents)}
                  </strong>
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {hubPayments.byAccount.map((acc) => (
                  <div
                    key={acc.accountId}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
                  >
                    <p className="text-xs font-semibold text-[#142B35] dark:text-white">
                      {acc.accountName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {acc.count} operação(ões) · Pago:{' '}
                      <strong className="font-mono-tabular text-emerald-600 dark:text-emerald-400">
                        {formatBRL(acc.paidOutflowsCents)}
                      </strong>
                      {acc.receivedInflowsCents > 0
                        ? ` · Recebido: ${formatBRL(acc.receivedInflowsCents)}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Settled ledger history table */}
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#142B35] dark:text-white">
                Histórico de Pagamentos Realizados por Contas Vencidas
              </span>
              <span className="text-xs font-mono-tabular text-emerald-600 dark:text-emerald-400">
                Total pago acumulado: <strong>{formatBRL(hubPayments?.paidOutflowsCents ?? 0)}</strong>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500 bg-slate-50/70 dark:bg-slate-800/30">
                    <th className="py-3 px-4 font-medium">Descrição / Doc</th>
                    <th className="py-3 px-4 font-medium">Conta Bancária</th>
                    <th className="py-3 px-4 font-medium">Vencimento Original</th>
                    <th className="py-3 px-4 font-medium">Data Pagamento</th>
                    <th className="py-3 px-4 font-medium text-right">Valor Liquidado</th>
                    <th className="py-3 px-4 font-medium text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredPaymentsHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-xs text-slate-400">
                        Nenhum pagamento registrado ainda pelo atalho Contas Vencidas.
                      </td>
                    </tr>
                  ) : (
                    filteredPaymentsHistory.map((tx) => {
                      const pmName = tx.paymentMethodId
                        ? paymentMethodMap.get(tx.paymentMethodId)
                        : null;
                      return (
                        <tr
                          key={tx.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <p className="font-medium text-[#142B35] dark:text-white">
                              {tx.description}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {tx.type === 'income'
                                ? 'Recebimento'
                                : tx.type === 'invoice_payment'
                                ? 'Pagamento de Fatura'
                                : 'Pagamento de Despesa'}
                              {tx.documentNumber ? ` · Doc ${tx.documentNumber}` : ''}
                              {pmName ? ` · ${pmName}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                            {tx.accountName}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono-tabular text-slate-500">
                            {formatDateBR(tx.dueDate)}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono-tabular text-[#142B35] dark:text-slate-200">
                            {formatDateBR(tx.settlementDate)}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-semibold font-mono-tabular ${
                              tx.type === 'income'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-[#142B35] dark:text-white'
                            }`}
                          >
                            {formatBRL(tx.amountCents)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {onEditTx && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onEditTx({
                                      id: tx.id,
                                      type: tx.type === 'income' ? 'income' : 'expense',
                                      description: tx.description,
                                      amountCents: tx.amountCents,
                                      competenceDate: tx.settlementDate,
                                      dueDate: tx.dueDate,
                                      settlementDate: tx.settlementDate,
                                      isSettled: true,
                                      accountId: tx.accountId,
                                      categoryId: tx.categoryId,
                                      subcategoryId: tx.subcategoryId,
                                      contactId: tx.contactId,
                                      paymentMethodId: tx.paymentMethodId,
                                      documentNumber: tx.documentNumber,
                                      notes: tx.notes,
                                    })
                                  }
                                  title="Editar lançamento realizado"
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDelete({
                                    id: tx.id,
                                    source: 'transaction',
                                    description: tx.description,
                                  })
                                }
                                title="Excluir pagamento"
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* Comprehensive Payment, Edit & Delete Menu Modal */}
      <Modal
        open={Boolean(selectedItem)}
        onClose={() => setSelectedItem(null)}
        title={selectedItem ? selectedItem.description : 'Gerenciar Conta Vencida'}
        subtitle={
          selectedItem
            ? `${selectedItem.typeLabel} · Vencimento ${formatDateBR(selectedItem.dueDate)} (${selectedItem.daysOverdue} ${
                selectedItem.daysOverdue === 1 ? 'dia' : 'dias'
              } em atraso) · Saldo em aberto: ${formatBRL(selectedItem.remainingCents)}`
            : undefined
        }
        maxWidth="max-w-2xl"
      >
        {selectedItem && (
          <div className="space-y-5">
            {/* Menu Navigation Tabs */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setMenuTab('pay')}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  menuTab === 'pay'
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#142B35]'
                }`}
              >
                {selectedItem.direction === 'inflow'
                  ? 'Registrar Recebimento'
                  : 'Registrar Pagamento'}
              </button>
              <button
                type="button"
                onClick={() => setMenuTab('edit')}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  menuTab === 'edit'
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-[#142B35]'
                }`}
              >
                Editar Conta / Dados
              </button>
              <button
                type="button"
                onClick={() => setMenuTab('delete')}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  menuTab === 'delete'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                }`}
              >
                Excluir
              </button>
            </div>

            {menuTab === 'pay' && (
              <form onSubmit={handleSubmitPayment} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Valor a {selectedItem.direction === 'inflow' ? 'receber' : 'pagar'} (R$)
                      </label>
                      <button
                        type="button"
                        onClick={() => setPayAmount(centsToInputString(selectedItem.remainingCents))}
                        className="text-[11px] font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                      >
                        Quitar saldo ({formatBRL(selectedItem.remainingCents)})
                      </button>
                    </div>
                    <input
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      className={`${inputCls} font-mono-tabular`}
                      required
                    />
                  </div>

                  <div>
                    <label className={labelCls}>
                      Data do {selectedItem.direction === 'inflow' ? 'recebimento' : 'pagamento'}
                    </label>
                    <input
                      type="date"
                      value={payDate}
                      onChange={(e) => setPayDate(e.target.value)}
                      className={inputCls}
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Conta bancária</label>
                    <select
                      value={payAccountId}
                      onChange={(e) => setPayAccountId(e.target.value)}
                      className={inputCls}
                      required
                    >
                      <option value="">Selecione uma conta</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={String(acc.id)}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelCls}>Forma de pagamento (opcional)</label>
                    <select
                      value={payMethodId}
                      onChange={(e) => setPayMethodId(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Não informado</option>
                      {paymentMethods.map((pm) => (
                        <option key={pm.id} value={String(pm.id)}>
                          {pm.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Número do documento (automático se vazio)</label>
                    <input
                      value={payDocNumber}
                      onChange={(e) => setPayDocNumber(e.target.value)}
                      placeholder="Ex: 001.14/12/2026 (auto)"
                      className={`${inputCls} font-mono-tabular`}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Observações do pagamento</label>
                    <input
                      value={payNotes}
                      onChange={(e) => setPayNotes(e.target.value)}
                      placeholder="Comprovante, juros/desconto ou detalhe..."
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Atualiza saldo bancário, fluxo de caixa, DRE e total de pagamentos em Contas Vencidas.
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setSelectedItem(null)}
                    >
                      Cancelar
                    </Button>
                    <Button type="submit" disabled={savingAction}>
                      <Check className="w-4 h-4" />
                      {savingAction
                        ? 'Registrando...'
                        : selectedItem.direction === 'inflow'
                        ? 'Confirmar Recebimento'
                        : 'Marcar como Pago'}
                    </Button>
                  </div>
                </div>
              </form>
            )}

            {menuTab === 'edit' && (
              <div className="space-y-4">
                {selectedItem.source === 'invoice' ? (
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 space-y-3">
                    <p className="text-sm font-medium text-[#142B35] dark:text-white">
                      Fatura de Cartão de Crédito
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      O valor total de {formatBRL(selectedItem.totalCents)} é calculado pelas compras lançadas na fatura. Para alterar compras ou fechamento do cartão, acesse o módulo de Faturas ou registre o pagamento na aba anterior.
                    </p>
                    {onNavigate && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSelectedItem(null);
                          onNavigate('invoices');
                        }}
                      >
                        <Receipt className="w-4 h-4" />
                        Ir para Faturas de Cartão
                      </Button>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleSubmitEdit} className="space-y-4">
                    <div>
                      <label className={labelCls}>Descrição</label>
                      <input
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        className={inputCls}
                        required
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className={labelCls}>Valor Total (R$)</label>
                        <input
                          value={editAmount}
                          onChange={(e) => setEditAmount(e.target.value)}
                          className={`${inputCls} font-mono-tabular`}
                          required
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Vencimento</label>
                        <input
                          type="date"
                          value={editDueDate}
                          onChange={(e) => setEditDueDate(e.target.value)}
                          className={inputCls}
                          required
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Conta Bancária</label>
                        <select
                          value={editAccountId}
                          onChange={(e) => setEditAccountId(e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Sem conta vinculada</option>
                          {accounts.map((acc) => (
                            <option key={acc.id} value={String(acc.id)}>
                              {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>Categoria</label>
                        <select
                          value={editCategoryId}
                          onChange={(e) => {
                            setEditCategoryId(e.target.value);
                            setEditSubcategoryId('');
                          }}
                          className={inputCls}
                        >
                          <option value="">Sem categoria</option>
                          {editCategoriesForDirection.map((cat) => (
                            <option key={cat.id} value={String(cat.id)}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className={labelCls}>Subcategoria</label>
                        <select
                          value={editSubcategoryId}
                          onChange={(e) => setEditSubcategoryId(e.target.value)}
                          className={inputCls}
                          disabled={!selectedEditCategory?.subcategories?.length}
                        >
                          <option value="">Sem subcategoria</option>
                          {(selectedEditCategory?.subcategories || []).map((sub) => (
                            <option key={sub.id} value={String(sub.id)}>
                              {sub.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className={labelCls}>
                          {selectedItem.direction === 'inflow' ? 'Cliente / Pagador' : 'Fornecedor / Favorecido'}
                        </label>
                        <select
                          value={editContactId}
                          onChange={(e) => setEditContactId(e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Nenhum</option>
                          {contacts.map((c) => (
                            <option key={c.id} value={String(c.id)}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className={labelCls}>Centro de Custo</label>
                        <select
                          value={editCostCenterId}
                          onChange={(e) => setEditCostCenterId(e.target.value)}
                          className={inputCls}
                        >
                          <option value="">Nenhum</option>
                          {costCenters.map((cc) => (
                            <option key={cc.id} value={String(cc.id)}>
                              {cc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className={labelCls}>Observações</label>
                      <textarea
                        rows={2}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        className={inputCls}
                      />
                    </div>

                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        {selectedItem.source === 'transaction' && onEditTx && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              const current = selectedItem;
                              setSelectedItem(null);
                              onEditTx({
                                id: current.id,
                                type: current.txType || (current.direction === 'inflow' ? 'income' : 'expense'),
                                description: current.description,
                                amountCents: current.totalCents,
                                dueDate: current.dueDate,
                                competenceDate: current.dueDate,
                                isSettled: false,
                                accountId: current.accountId,
                                categoryId: current.categoryId,
                                subcategoryId: current.subcategoryId,
                                costCenterId: current.costCenterId,
                                contactId: current.contactId,
                                paymentMethodId: current.paymentMethodId,
                                documentNumber: current.documentNumber,
                                notes: current.notes,
                              });
                            }}
                          >
                            Abrir modal completo (anexos/regras)
                          </Button>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setSelectedItem(null)}
                        >
                          Cancelar
                        </Button>
                        <Button type="submit" disabled={savingAction}>
                          {savingAction ? 'Salvando...' : 'Salvar alterações'}
                        </Button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            )}

            {menuTab === 'delete' && (
              <div className="space-y-4">
                {selectedItem.source === 'invoice' ? (
                  <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 text-xs text-slate-600 dark:text-slate-300">
                    Faturas consolidadas de cartão de crédito não são excluídas diretamente. Para remover cobranças específicas, gerencie os lançamentos da fatura em Cartões de Crédito.
                  </div>
                ) : (
                  <div className="p-4 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/20 space-y-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-rose-800 dark:text-rose-300">
                          Confirmar exclusão do registro vencido
                        </p>
                        <p className="text-xs text-rose-700 dark:text-rose-400 mt-1">
                          Esta ação removerá permanentemente{' '}
                          <strong>{selectedItem.description}</strong> ({formatBRL(selectedItem.remainingCents)}) do sistema.
                        </p>
                      </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setMenuTab('pay')}
                      >
                        Voltar
                      </Button>
                      <Button
                        type="button"
                        variant="danger"
                        disabled={deleting}
                        onClick={() =>
                          executeDelete({
                            id: selectedItem.id,
                            source: selectedItem.source,
                            description: selectedItem.description,
                          })
                        }
                      >
                        <Trash2 className="w-4 h-4" />
                        {deleting ? 'Excluindo...' : 'Excluir definitivamente'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) void executeDelete(confirmDelete);
        }}
        title="Excluir registro"
        message={
          confirmDelete
            ? `Tem certeza que deseja excluir "${confirmDelete.description}"?`
            : undefined
        }
        loading={deleting}
      />
    </div>
  );
}
