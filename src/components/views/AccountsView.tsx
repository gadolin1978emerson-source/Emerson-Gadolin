import React, { useEffect, useState } from 'react';
import { Archive, Download, Edit2, FileText, Plus, Printer, Trash2 } from 'lucide-react';
import {
  apiFetch,
  centsToInputString,
  formatBRL,
  formatDateBR,
  parseCurrencyToCents,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { BankBadge, Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export function AccountsView({ initialTab = 'accounts' }: { initialTab?: 'accounts' | 'statements' }) {
  const { realtimeTick, notifyToast } = useAuth();
  const [tab, setTab] = useState<'accounts' | 'statements'>(initialTab);
  const [accounts, setAccounts] = useState<Array<Record<string, unknown>>>([]);
  const [institutions, setInstitutions] = useState<Array<{ id: number; name: string; shortName: string; category: string; brandColor: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [includeArchived, setIncludeArchived] = useState(false);

  // Account Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [accountType, setAccountType] = useState('corrente');
  const [agency, setAgency] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [initialBalance, setInitialBalance] = useState('0,00');
  const [initialDate, setInitialDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [deleteId, setDeleteId] = useState<number | null>(null);

  // Statement state
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [startDate, setStartDate] = useState(`${todayISO().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(todayISO());
  const [stmtCatId, setStmtCatId] = useState('');
  const [stmtType, setStmtType] = useState('');
  const [statementData, setStatementData] = useState<{
    openingBalanceCents: number;
    closingBalanceCents: number;
    entries: Array<Record<string, unknown>>;
  } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const [accs, insts, cats] = await Promise.all([
      apiFetch<Array<Record<string, unknown>>>(`/api/accounts?includeArchived=${includeArchived}`),
      apiFetch<Array<{ id: number; name: string; shortName: string; category: string; brandColor: string }>>('/api/institutions'),
      apiFetch<Array<{ id: number; name: string }>>('/api/categories'),
    ]);
    const sortedAccs = sortByNameAlphabetical(accs as Array<{ name?: string | null } & Record<string, unknown>>);
    setAccounts(sortedAccs);
    setInstitutions(insts);
    setCategories(sortCategoriesAlphabetical(cats));
    if (!selectedAccountId && sortedAccs[0]) {
      setSelectedAccountId(String(sortedAccs[0].id));
    }
  };

  useEffect(() => {
    void load();
  }, [includeArchived, realtimeTick]);

  const loadStatement = async () => {
    if (!selectedAccountId) return;
    const qs = new URLSearchParams({ startDate, endDate });
    if (stmtCatId) qs.set('categoryId', stmtCatId);
    if (stmtType) qs.set('type', stmtType);
    const data = await apiFetch<{
      openingBalanceCents: number;
      closingBalanceCents: number;
      entries: Array<Record<string, unknown>>;
    }>(`/api/accounts/${selectedAccountId}/statement?${qs.toString()}`);
    setStatementData(data);
  };

  useEffect(() => {
    if (tab === 'statements' && selectedAccountId) {
      void loadStatement();
    }
  }, [tab, selectedAccountId, startDate, endDate, stmtCatId, stmtType, realtimeTick]);

  const openNew = () => {
    setEditingId(null);
    setName('');
    setInstitutionId(institutions[0] ? String(institutions[0].id) : '');
    setAccountType('corrente');
    setAgency('');
    setAccountNumber('');
    setInitialBalance('0,00');
    setInitialDate(todayISO());
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (acc: Record<string, unknown>) => {
    setEditingId(Number(acc.id));
    setName(String(acc.name || ''));
    setInstitutionId(acc.institutionId ? String(acc.institutionId) : '');
    setAccountType(String(acc.accountType || 'corrente'));
    setAgency(String(acc.agency || ''));
    setAccountNumber(String(acc.accountNumber || ''));
    setInitialBalance(centsToInputString(Number(acc.initialBalanceCents || 0)));
    setInitialDate(String(acc.initialBalanceDate || todayISO()));
    setNotes(String(acc.notes || ''));
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name,
      institutionId: institutionId ? Number(institutionId) : null,
      accountType,
      agency,
      accountNumber,
      initialBalanceCents: parseCurrencyToCents(initialBalance),
      initialBalanceDate: initialDate,
      notes,
    };
    if (editingId) {
      await apiFetch(`/api/accounts/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      notifyToast('Conta atualizada', name, 'success');
    } else {
      await apiFetch('/api/accounts', { method: 'POST', body: JSON.stringify(payload) });
      notifyToast('Conta cadastrada', name, 'success');
    }
    setModalOpen(false);
    void load();
  };

  const exportStatementCSV = () => {
    if (!statementData) return;
    const header = 'Data;Descricao;Tipo;Entrada;Saida;Saldo Acumulado\n';
    const lines = statementData.entries
      .map((e) =>
        [
          formatDateBR(String(e.date)),
          String(e.description).replace(/;/g, ','),
          String(e.type),
          (Number(e.creditCents) / 100).toFixed(2).replace('.', ','),
          (Number(e.debitCents) / 100).toFixed(2).replace('.', ','),
          (Number(e.accumulatedBalanceCents) / 100).toFixed(2).replace('.', ','),
        ].join(';')
      )
      .join('\n');
    const blob = new Blob([header + lines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `extrato_kendyweb_${selectedAccountId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Contas Bancárias & Extratos
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Catálogo de instituições brasileiras, saldos em tempo real e extratos individuais
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="w-4 h-4" />
          Nova conta bancária
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('accounts')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'accounts'
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Minhas Contas
          </button>
          <button
            type="button"
            onClick={() => setTab('statements')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === 'statements'
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Extratos Bancários
          </button>
        </div>

        {tab === 'accounts' && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded border-slate-300"
            />
            Exibir contas arquivadas
          </label>
        )}
      </div>

      {tab === 'accounts' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {accounts.map((acc) => {
            const inst = acc.institution as { name: string; shortName: string; brandColor: string } | null;
            return (
              <Card key={String(acc.id)} className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <BankBadge shortName={inst?.shortName || String(acc.name)} brandColor={inst?.brandColor} />
                    <div className="min-w-0">
                      <p className="font-semibold text-[#142B35] dark:text-white truncate">{String(acc.name)}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {inst?.name || 'Banco Personalizado'} · {String(acc.accountType)}
                      </p>
                      {(Boolean(acc.agency) || Boolean(acc.accountNumber)) && (
                        <p className="text-[11px] text-slate-400 font-mono-tabular">
                          Ag: {String(acc.agency || '—')} · Cc: {String(acc.accountNumber || '—')}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAccountId(String(acc.id));
                        setTab('statements');
                      }}
                      className="p-1.5 text-slate-500 hover:text-[#142B35] dark:hover:text-white rounded cursor-pointer"
                      title="Ver extrato"
                    >
                      <FileText className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(acc)}
                      className="p-1.5 text-slate-500 hover:text-[#142B35] dark:hover:text-white rounded cursor-pointer"
                      title="Editar"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/accounts/${acc.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ isArchived: !acc.isArchived }),
                        });
                        void load();
                      }}
                      className="p-1.5 text-slate-500 hover:text-amber-600 rounded cursor-pointer"
                      title={acc.isArchived ? 'Desarquivar' : 'Arquivar'}
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteId(Number(acc.id))}
                      className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                      title="Excluir"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-400 block">Saldo atual</span>
                    <span className="text-base font-display font-bold font-mono-tabular text-[#142B35] dark:text-white">
                      {formatBRL(Number(acc.currentBalanceCents || 0))}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400 block">Saldo projetado</span>
                    <span className="text-sm font-mono-tabular font-medium text-slate-600 dark:text-slate-300">
                      {formatBRL(Number(acc.projectedBalanceCents || 0))}
                    </span>
                  </div>
                </div>
              </Card>
            );
          })}

          {accounts.length === 0 && (
            <Card className="p-8 col-span-full text-center space-y-3">
              <p className="text-sm text-slate-500">Você ainda não cadastrou nenhuma conta bancária.</p>
              <Button onClick={openNew}>Cadastrar primeira conta</Button>
            </Card>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <Card className="p-4 no-print">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <label className={labelCls}>Conta bancária</label>
                <select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)} className={inputCls}>
                  {accounts.map((a) => (
                    <option key={String(a.id)} value={String(a.id)}>
                      {String(a.name)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Data inicial</label>
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Data final</label>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Categoria</label>
                <select value={stmtCatId} onChange={(e) => setStmtCatId(e.target.value)} className={inputCls}>
                  <option value="">Todas</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={exportStatementCSV}>
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </Button>
                <Button variant="secondary" size="sm" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir
                </Button>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            {statementData && (
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-4 text-xs bg-slate-50 dark:bg-slate-800/40">
                <span>
                  Saldo anterior: <strong className="font-mono-tabular">{formatBRL(statementData.openingBalanceCents)}</strong>
                </span>
                <span>
                  Saldo final do período: <strong className="font-mono-tabular">{formatBRL(statementData.closingBalanceCents)}</strong>
                </span>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                    <th className="px-5 py-3 font-medium">Data</th>
                    <th className="px-5 py-3 font-medium">Descrição</th>
                    <th className="px-5 py-3 font-medium">Tipo</th>
                    <th className="px-5 py-3 font-medium text-right">Entrada</th>
                    <th className="px-5 py-3 font-medium text-right">Saída</th>
                    <th className="px-5 py-3 font-medium text-right">Saldo Acumulado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(statementData?.entries || []).map((entry) => (
                    <tr key={String(entry.id)}>
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                        {formatDateBR(String(entry.date))}
                      </td>
                      <td className="px-5 py-3 font-medium text-[#142B35] dark:text-white">{String(entry.description)}</td>
                      <td className="px-5 py-3 text-xs text-slate-500">{String(entry.type)}</td>
                      <td className="px-5 py-3 text-right font-mono-tabular text-emerald-600 dark:text-emerald-400">
                        {Number(entry.creditCents) > 0 ? formatBRL(Number(entry.creditCents)) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular text-rose-600 dark:text-rose-400">
                        {Number(entry.debitCents) > 0 ? formatBRL(Number(entry.debitCents)) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-mono-tabular font-semibold text-[#142B35] dark:text-white">
                        {formatBRL(Number(entry.accumulatedBalanceCents))}
                      </td>
                    </tr>
                  ))}
                  {(!statementData || statementData.entries.length === 0) && (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-400">
                        Nenhuma movimentação encontrada neste extrato para o período selecionado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editingId ? 'Editar Conta Bancária' : 'Nova Conta Bancária'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Nome da conta</label>
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Itaú Principal" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Instituição financeira</label>
              <select value={institutionId} onChange={(e) => setInstitutionId(e.target.value)} className={inputCls}>
                <option value="">Personalizada</option>
                {institutions.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.category})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Tipo de conta</label>
              <select value={accountType} onChange={(e) => setAccountType(e.target.value)} className={inputCls}>
                <option value="corrente">Conta Corrente</option>
                <option value="poupanca">Poupança</option>
                <option value="digital">Conta Digital</option>
                <option value="investimento">Corretora / Investimento</option>
                <option value="carteira">Carteira / Espécie</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Agência</label>
              <input value={agency} onChange={(e) => setAgency(e.target.value)} placeholder="0001" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Número da conta</label>
              <input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} placeholder="12345-6" className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Saldo inicial (R$)</label>
              <input value={initialBalance} onChange={(e) => setInitialBalance(e.target.value)} className={`${inputCls} font-mono-tabular`} />
            </div>
            <div>
              <label className={labelCls}>Data do saldo inicial</label>
              <input type="date" value={initialDate} onChange={(e) => setInitialDate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Observações</label>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">Salvar conta</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        message="Você realmente deseja excluir esta conta bancária e seus lançamentos vinculados?"
        onConfirm={async () => {
          if (deleteId === null) return;
          await apiFetch(`/api/accounts/${deleteId}`, { method: 'DELETE' });
          setDeleteId(null);
          notifyToast('Conta excluída', undefined, 'success');
          void load();
        }}
      />
    </div>
  );
}
