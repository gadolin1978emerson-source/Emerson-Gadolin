import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Edit2,
  Paperclip,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  classifyLaunchDueStatus,
  formatBRL,
  formatDateBR,
  isDateWithinPeriod,
  localTodayISO,
  parseCurrencyToCents,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';
import type { QuickActionKind } from '../modals/QuickTransactionModal.tsx';
import { AttachmentPreviewModal, type PreviewAttachmentItem } from '../modals/AttachmentPreviewModal.tsx';

export function TransactionsView({
  initialTab = 'all',
  globalSearch = '',
  onNewAction,
  onEditTx,
}: {
  initialTab?: 'all' | 'settled' | 'transfers';
  globalSearch?: string;
  onNewAction: (kind: QuickActionKind) => void;
  onEditTx: (tx: Record<string, unknown>) => void;
}) {
  const { realtimeTick, notifyToast } = useAuth();
  const [tab, setTab] = useState<'all' | 'settled' | 'transfers'>(initialTab);
  const [transactions, setTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [transfers, setTransfers] = useState<Array<Record<string, unknown>>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [search, setSearch] = useState(globalSearch);
  const [filterType, setFilterType] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterAccountId, setFilterAccountId] = useState('all');
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');
  const [sortOrder, setSortOrder] = useState<'date_desc' | 'date_asc' | 'amount_desc'>('date_desc');
  const [page, setPage] = useState(1);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [deleteTransferId, setDeleteTransferId] = useState<number | null>(null);

  // Transfer modal
  const [transferModal, setTransferModal] = useState(false);
  const [trFrom, setTrFrom] = useState('');
  const [trTo, setTrTo] = useState('');
  const [trAmount, setTrAmount] = useState('');
  const [trDate, setTrDate] = useState(todayISO());
  const [trDesc, setTrDesc] = useState('Transferência entre contas');

  // Attachment preview state
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewItems, setPreviewItems] = useState<PreviewAttachmentItem[]>([]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setSearch(globalSearch);
  }, [globalSearch]);

  const load = async () => {
    const [txs, trs, accs, cats] = await Promise.all([
      apiFetch<Array<Record<string, unknown>>>('/api/transactions'),
      apiFetch<Array<Record<string, unknown>>>('/api/transfers'),
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<Array<{ id: number; name: string }>>('/api/categories'),
    ]);
    const sortedAccounts = sortByNameAlphabetical(accs);
    setTransactions(txs);
    setTransfers(trs);
    setAccounts(sortedAccounts);
    setCategories(sortCategoriesAlphabetical(cats));
    if (sortedAccounts[0] && !trFrom) setTrFrom(String(sortedAccounts[0].id));
    if (sortedAccounts[1] && !trTo) setTrTo(String(sortedAccounts[1].id));
  };

  useEffect(() => {
    void load();
  }, [realtimeTick]);

  const accMap = new Map(accounts.map((a) => [a.id, a.name]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const todayLocal = localTodayISO();

  const filtered = transactions
    .filter((tx) => {
      if (tab === 'settled' && !tx.isSettled) return false;
      if (filterType !== 'all' && tx.type !== filterType) return false;
      if (filterAccountId !== 'all' && Number(tx.accountId) !== Number(filterAccountId)) return false;
      if (filterStartDate || filterEndDate) {
        const refDate =
          tab === 'settled'
            ? String(tx.settlementDate || tx.competenceDate || tx.dueDate || '')
            : String(tx.competenceDate || tx.dueDate || '');
        if (!isDateWithinPeriod(refDate, filterStartDate, filterEndDate)) return false;
      }
      if (filterStatus !== 'all') {
        const statusInfo = classifyLaunchDueStatus({
          isSettled: Boolean(tx.isSettled),
          dueDate: String(tx.dueDate || tx.competenceDate || ''),
          today: todayLocal,
        });
        if (filterStatus === 'open') {
          if (statusInfo.code === 'settled') return false;
        } else if (statusInfo.code !== filterStatus) {
          return false;
        }
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const desc = String(tx.description || '').toLowerCase();
        const doc = String(tx.documentNumber || '').toLowerCase();
        const cat = tx.categoryId ? (catMap.get(Number(tx.categoryId)) || '').toLowerCase() : '';
        if (!desc.includes(q) && !doc.includes(q) && !cat.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const aDate =
        tab === 'settled'
          ? String(a.settlementDate || a.competenceDate || '')
          : String(a.competenceDate || '');
      const bDate =
        tab === 'settled'
          ? String(b.settlementDate || b.competenceDate || '')
          : String(b.competenceDate || '');
      if (sortOrder === 'date_asc') return aDate.localeCompare(bDate) || Number(a.id) - Number(b.id);
      if (sortOrder === 'amount_desc') return Number(b.amountCents) - Number(a.amountCents);
      return bDate.localeCompare(aDate) || Number(b.id) - Number(a.id);
    });

  const filteredTransfers = transfers.filter((tr) => {
    if (filterAccountId !== 'all') {
      const targetId = Number(filterAccountId);
      if (Number(tr.fromAccountId) !== targetId && Number(tr.toAccountId) !== targetId) return false;
    }
    if (filterStartDate || filterEndDate) {
      if (!isDateWithinPeriod(String(tr.transferDate || ''), filterStartDate, filterEndDate)) {
        return false;
      }
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      const desc = String(tr.description || '').toLowerCase();
      const fromName = (accMap.get(Number(tr.fromAccountId)) || '').toLowerCase();
      const toName = (accMap.get(Number(tr.toAccountId)) || '').toLowerCase();
      if (!desc.includes(q) && !fromName.includes(q) && !toName.includes(q)) return false;
    }
    return true;
  });

  const hasActiveFilters =
    filterAccountId !== 'all' ||
    filterType !== 'all' ||
    filterStatus !== 'all' ||
    filterStartDate !== '' ||
    filterEndDate !== '' ||
    search.trim().length > 0;
  const filteredIncomeCents = filtered
    .filter((tx) => tx.type === 'income' || tx.type === 'transfer_in')
    .reduce((sum, tx) => sum + Number(tx.amountCents || 0), 0);
  const filteredExpenseCents = filtered
    .filter((tx) => tx.type !== 'income' && tx.type !== 'transfer_in')
    .reduce((sum, tx) => sum + Number(tx.amountCents || 0), 0);

  const pageSize = 15;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleToggleSettle = async (tx: Record<string, unknown>) => {
    await apiFetch(`/api/transactions/${tx.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isSettled: !tx.isSettled }),
    });
    notifyToast(tx.isSettled ? 'Lançamento reaberto' : 'Lançamento liquidado', String(tx.description), 'success');
    void load();
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromAccountId: Number(trFrom),
          toAccountId: Number(trTo),
          amountCents: parseCurrencyToCents(trAmount),
          transferDate: trDate,
          description: trDesc,
        }),
      });
      notifyToast('Transferência realizada', trDesc, 'success');
      setTransferModal(false);
      setTrAmount('');
      void load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Erro na transferência.', 'error');
    }
  };

  const handleOpenTxAttachments = async (txId: number) => {
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewItems([]);
    try {
      const list = await apiFetch<Array<{ id: number; fileName: string; mimeType: string; sizeBytes: number }>>(
        `/api/transactions/${txId}/attachments`
      );
      setPreviewItems(
        list.map((att) => ({
          key: `tx_${txId}_att_${att.id}`,
          id: att.id,
          name: att.fileName,
          mime: att.mimeType,
          sizeBytes: att.sizeBytes,
        }))
      );
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Não foi possível carregar anexos.', 'error');
      setPreviewOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleLoadAttachmentData = async (item: PreviewAttachmentItem) => {
    const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
      `/api/attachments/${item.id}/download`
    );
    return {
      name: data.fileName,
      mime: data.mimeType,
      dataUrl: `data:${data.mimeType};base64,${data.fileDataBase64}`,
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Movimentação Financeira
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Controle completo de receitas, despesas, liquidações e transferências entre contas
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setTransferModal(true)}>
            <ArrowLeftRight className="w-4 h-4" />
            Transferência
          </Button>
          <Button variant="primary" size="sm" onClick={() => onNewAction('expense')}>
            <Plus className="w-4 h-4" />
            Novo lançamento
          </Button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          {[
            { id: 'all', label: 'Todos os lançamentos' },
            { id: 'settled', label: 'Pagas e recebidas' },
            { id: 'transfers', label: 'Transferências' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={tab === 'transfers' ? 'Pesquisar transferência...' : 'Pesquisar lançamento...'}
              className={`${inputCls} pl-8 py-1.5 text-xs w-52`}
            />
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E] text-xs">
            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Período:</span>
            <input
              type="date"
              aria-label="Data de início"
              title="Data de início"
              value={filterStartDate}
              onChange={(e) => {
                setFilterStartDate(e.target.value);
                setPage(1);
              }}
              className="bg-transparent text-xs font-mono-tabular text-[#303A40] dark:text-slate-100 focus:outline-none cursor-pointer"
            />
            <span className="text-slate-400">até</span>
            <input
              type="date"
              aria-label="Data final"
              title="Data final"
              value={filterEndDate}
              onChange={(e) => {
                setFilterEndDate(e.target.value);
                setPage(1);
              }}
              className="bg-transparent text-xs font-mono-tabular text-[#303A40] dark:text-slate-100 focus:outline-none cursor-pointer"
            />
          </div>
          <select
            aria-label="Filtrar por conta bancária"
            value={filterAccountId}
            onChange={(e) => {
              setFilterAccountId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
          >
            <option value="all">Todas as contas</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={String(acc.id)}>
                {acc.name}
              </option>
            ))}
          </select>
          {tab !== 'transfers' && (
            <>
              <select
                aria-label="Filtrar por tipo de lançamento"
                value={filterType}
                onChange={(e) => {
                  setFilterType(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
              >
                <option value="all">Todos os tipos</option>
                <option value="income">Receitas</option>
                <option value="expense">Despesas</option>
                <option value="invoice_payment">Pagamento de fatura</option>
              </select>
              <select
                aria-label="Filtrar por situação de vencimento"
                value={filterStatus}
                onChange={(e) => {
                  setFilterStatus(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
              >
                <option value="all">Todas as situações</option>
                <option value="open">Em aberto (não liquidados)</option>
                <option value="overdue">Vencido</option>
                <option value="due_today">Vence hoje</option>
                <option value="due_soon">A vencer em até 5 dias</option>
                <option value="upcoming">A vencer (no prazo)</option>
                <option value="settled">Liquidado</option>
              </select>
              <select
                aria-label="Ordenar lançamentos"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#19262E]"
              >
                <option value="date_desc">Mais recentes</option>
                <option value="date_asc">Mais antigos</option>
                <option value="amount_desc">Maior valor</option>
              </select>
            </>
          )}
        </div>
      </div>

      {hasActiveFilters && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
            <span>
              {tab === 'transfers'
                ? `${filteredTransfers.length} transferência(s) filtrada(s)`
                : `${filtered.length} lançamento(s) filtrado(s)`}
            </span>
            {filterAccountId !== 'all' && (
              <span className="font-medium text-[#142B35] dark:text-[#D6B45B]">
                Conta: {accMap.get(Number(filterAccountId)) || '—'}
              </span>
            )}
            {(filterStartDate || filterEndDate) && (
              <span className="font-medium text-[#142B35] dark:text-[#D6B45B] font-mono-tabular">
                Período:{' '}
                {filterStartDate && filterEndDate
                  ? `${formatDateBR(filterStartDate)} a ${formatDateBR(filterEndDate)}`
                  : filterStartDate
                  ? `a partir de ${formatDateBR(filterStartDate)}`
                  : `até ${formatDateBR(filterEndDate)}`}
              </span>
            )}
            {tab !== 'transfers' && (
              <>
                <span className="text-emerald-600 dark:text-emerald-400 font-mono-tabular font-medium">
                  Entradas: {formatBRL(filteredIncomeCents)}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-mono-tabular font-medium">
                  Saídas: {formatBRL(filteredExpenseCents)}
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setFilterAccountId('all');
              setFilterType('all');
              setFilterStatus('all');
              setFilterStartDate('');
              setFilterEndDate('');
              setSearch('');
              setPage(1);
            }}
            className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
          >
            Limpar filtros
          </button>
        </div>
      )}

      {tab === 'transfers' ? (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <th className="px-5 py-3 font-medium">Data</th>
                  <th className="px-5 py-3 font-medium">Descrição</th>
                  <th className="px-5 py-3 font-medium">Origem</th>
                  <th className="px-5 py-3 font-medium">Destino</th>
                  <th className="px-5 py-3 font-medium text-right">Valor</th>
                  <th className="px-5 py-3 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredTransfers.map((tr) => (
                  <tr key={String(tr.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                      {formatDateBR(String(tr.transferDate))}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#142B35] dark:text-white">{String(tr.description)}</td>
                    <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {accMap.get(Number(tr.fromAccountId)) || '—'}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {accMap.get(Number(tr.toAccountId)) || '—'}
                    </td>
                    <td className="px-5 py-3 text-right font-mono-tabular font-semibold text-blue-600 dark:text-blue-400">
                      {formatBRL(Number(tr.amountCents))}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteTransferId(Number(tr.id))}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredTransfers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-400">
                      {hasActiveFilters
                        ? 'Nenhuma transferência encontrada para os filtros atuais.'
                        : 'Nenhuma transferência registrada.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <th className="px-5 py-3 font-medium">Competência</th>
                  <th className="px-5 py-3 font-medium">Vencimento</th>
                  <th className="px-5 py-3 font-medium">Descrição</th>
                  <th className="px-5 py-3 font-medium">Categoria</th>
                  <th className="px-5 py-3 font-medium">Conta</th>
                  <th className="px-5 py-3 font-medium">Situação</th>
                  <th className="px-5 py-3 font-medium text-right">Valor</th>
                  <th className="px-5 py-3 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginated.map((tx) => {
                  const isPos = tx.type === 'income' || tx.type === 'transfer_in';
                  const isTransfer = tx.type === 'transfer_in' || tx.type === 'transfer_out';
                  const attCount = Number(tx.attachmentCount || 0);
                  const dueDateStr = String(tx.dueDate || tx.competenceDate || '');
                  const statusInfo = classifyLaunchDueStatus({
                    isSettled: Boolean(tx.isSettled),
                    dueDate: dueDateStr,
                    today: todayLocal,
                  });
                  const statusToneCls =
                    statusInfo.code === 'settled'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900 font-medium'
                      : statusInfo.code === 'overdue'
                      ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-300 dark:border-rose-900 font-semibold'
                      : statusInfo.code === 'due_today'
                      ? 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 font-semibold'
                      : statusInfo.code === 'due_soon'
                      ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900 font-medium'
                      : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/30 dark:text-sky-300 dark:border-sky-900 font-medium';

                  return (
                    <tr key={String(tx.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                        <div>{formatDateBR(String(tx.competenceDate))}</div>
                        {Boolean(tx.isSettled && tx.settlementDate && String(tx.settlementDate).slice(0, 10) !== String(tx.competenceDate).slice(0, 10)) && (
                          <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                            Liq: {formatDateBR(String(tx.settlementDate))}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
                        {formatDateBR(dueDateStr)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[#142B35] dark:text-white">{String(tx.description)}</span>
                          {attCount > 0 && (
                            <button
                              type="button"
                              onClick={() => handleOpenTxAttachments(Number(tx.id))}
                              title="Visualizar anexo(s)"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer"
                            >
                              <Paperclip className="w-3 h-3" />
                              {attCount}
                            </button>
                          )}
                        </div>
                        {Boolean(tx.documentNumber) && (
                          <div className="text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500 mt-0.5">
                            Doc: {String(tx.documentNumber)}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-500">
                        {tx.categoryId ? catMap.get(Number(tx.categoryId)) || '—' : isTransfer ? 'Transferência' : '—'}
                      </td>
                      <td className="px-5 py-3 text-xs text-slate-500">{accMap.get(Number(tx.accountId)) || '—'}</td>
                      <td className="px-5 py-3 text-xs whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleToggleSettle(tx)}
                          title={tx.isSettled ? 'Clique para reabrir' : 'Clique para liquidar'}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] cursor-pointer transition-opacity hover:opacity-85 ${statusToneCls}`}
                        >
                          {statusInfo.code === 'settled' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          ) : statusInfo.code === 'overdue' || statusInfo.code === 'due_today' ? (
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                          )}
                          {statusInfo.label}
                        </button>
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
                        {isPos ? '+' : '-'} {formatBRL(Number(tx.amountCents))}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {!isTransfer && (
                            <button
                              type="button"
                              onClick={() => onEditTx(tx)}
                              className="p-1.5 text-slate-500 hover:text-[#142B35] dark:hover:text-white rounded cursor-pointer"
                              title="Editar"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTargetId(Number(tx.id))}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                            title="Excluir"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {paginated.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-xs text-slate-400">
                      Nenhum lançamento encontrado para os filtros atuais.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
              <span>
                Página {page} de {totalPages} · {filtered.length} registros
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Anterior
                </Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Próxima
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={deleteTargetId !== null}
        onClose={() => setDeleteTargetId(null)}
        message="Você realmente deseja excluir este lançamento?"
        onConfirm={async () => {
          if (deleteTargetId === null) return;
          await apiFetch(`/api/transactions/${deleteTargetId}`, { method: 'DELETE' });
          setDeleteTargetId(null);
          notifyToast('Lançamento excluído', undefined, 'success');
          void load();
        }}
      />

      <ConfirmDialog
        open={deleteTransferId !== null}
        onClose={() => setDeleteTransferId(null)}
        message="Você realmente deseja excluir esta transferência? Os saldos das contas serão recalculados."
        onConfirm={async () => {
          if (deleteTransferId === null) return;
          await apiFetch(`/api/transfers/${deleteTransferId}`, { method: 'DELETE' });
          setDeleteTransferId(null);
          notifyToast('Transferência excluída', undefined, 'success');
          void load();
        }}
      />

      <Modal open={transferModal} onClose={() => setTransferModal(false)} title="Nova Transferência entre Contas">
        <form onSubmit={handleCreateTransfer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Conta de origem</label>
              <select required value={trFrom} onChange={(e) => setTrFrom(e.target.value)} className={inputCls}>
                <option value="">Selecione</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelCls}>Conta de destino</label>
              <select required value={trTo} onChange={(e) => setTrTo(e.target.value)} className={inputCls}>
                <option value="">Selecione</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Valor (R$)</label>
              <input required value={trAmount} onChange={(e) => setTrAmount(e.target.value)} placeholder="0,00" className={`${inputCls} font-mono-tabular`} />
            </div>
            <div>
              <label className={labelCls}>Data</label>
              <input type="date" value={trDate} onChange={(e) => setTrDate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Descrição</label>
            <input required value={trDesc} onChange={(e) => setTrDesc(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTransferModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Confirmar transferência
            </Button>
          </div>
        </form>
      </Modal>

      <AttachmentPreviewModal
        open={previewOpen}
        items={previewItems}
        loadingList={previewLoading}
        onLoadItem={handleLoadAttachmentData}
        onClose={() => setPreviewOpen(false)}
      />
    </div>
  );
}
