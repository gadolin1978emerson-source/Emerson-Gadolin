import React, { useEffect, useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { apiFetch, formatBRL, formatDateBR, parseCurrencyToCents, todayISO } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export function PayablesReceivablesView({ mode }: { mode: 'payables' | 'receivables' }) {
  const { realtimeTick, notifyToast } = useAuth();
  const isPayable = mode === 'payables';
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string; type: string }>>([]);
  const [contacts, setContacts] = useState<Array<{ id: number; name: string }>>([]);
  const [statusFilter, setStatusFilter] = useState('all');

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
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const load = async () => {
    const [list, accs, cats, conts] = await Promise.all([
      apiFetch<Array<Record<string, unknown>>>(isPayable ? '/api/payables' : '/api/receivables'),
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
    ]);
    setItems(list);
    setAccounts(accs);
    setCategories(cats.filter((c) => (isPayable ? c.type === 'expense' : c.type === 'income')));
    setContacts(conts);
    if (accs[0] && !accountId) setAccountId(String(accs[0].id));
    if (accs[0] && !settleAccountId) setSettleAccountId(String(accs[0].id));
  };

  useEffect(() => {
    void load();
  }, [mode, realtimeTick]);

  const contactMap = new Map(contacts.map((c) => [c.id, c.name]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const filtered = items.filter((i) => (statusFilter === 'all' ? true : i.status === statusFilter));

  const totalOpenCents = items
    .filter((i) => i.status !== 'paid' && i.status !== 'received' && i.status !== 'cancelled')
    .reduce((sum, i) => {
      const total = Number(i.amountCents || 0);
      const settled = Number(isPayable ? i.paidAmountCents : i.receivedAmountCents) || 0;
      return sum + Math.max(0, total - settled);
    }, 0);

  const totalOverdueCents = items
    .filter((i) => i.status === 'overdue')
    .reduce((sum, i) => {
      const total = Number(i.amountCents || 0);
      const settled = Number(isPayable ? i.paidAmountCents : i.receivedAmountCents) || 0;
      return sum + Math.max(0, total - settled);
    }, 0);

  const totalSettledCents = items.reduce(
    (sum, i) => sum + Number((isPayable ? i.paidAmountCents : i.receivedAmountCents) || 0),
    0
  );

  const filteredTotalCents = filtered.reduce((sum, i) => sum + Number(i.amountCents || 0), 0);
  const filteredRemainingCents = filtered.reduce((sum, i) => {
    const total = Number(i.amountCents || 0);
    const settled = Number(isPayable ? i.paidAmountCents : i.receivedAmountCents) || 0;
    return sum + Math.max(0, total - settled);
  }, 0);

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            {isPayable ? 'Contas a Pagar' : 'Contas a Receber'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPayable
              ? 'Gerencie compromissos com fornecedores, agendamentos e pagamentos parciais ou integrais'
              : 'Controle recebimentos previstos de clientes, cobranças e liquidações parciais'}
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" />
          {isPayable ? 'Nova conta a pagar' : 'Nova conta a receber'}
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPayable ? 'Soma em aberto a pagar' : 'Soma em aberto a receber'}
          </span>
          <p
            className={`text-xl font-display font-bold font-mono-tabular mt-1.5 ${
              isPayable ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {formatBRL(totalOpenCents)}
          </p>
        </Card>
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Soma vencida</span>
          <p className="text-xl font-display font-bold font-mono-tabular mt-1.5 text-amber-600 dark:text-amber-400">
            {formatBRL(totalOverdueCents)}
          </p>
        </Card>
        <Card className="p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isPayable ? 'Total já pago' : 'Total já recebido'}
          </span>
          <p className="text-xl font-display font-bold font-mono-tabular mt-1.5 text-[#142B35] dark:text-white">
            {formatBRL(totalSettledCents)}
          </p>
        </Card>
      </div>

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
                const settled = Number(isPayable ? item.paidAmountCents : item.receivedAmountCents);
                const remaining = Math.max(0, total - settled);
                const done = item.status === 'paid' || item.status === 'received' || item.status === 'cancelled';
                const contactKey = isPayable ? item.supplierId : item.clientId;
                return (
                  <tr key={String(item.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">
                      {formatDateBR(String(isPayable ? item.dueDate : item.expectedDate))}
                    </td>
                    <td className="px-5 py-3 font-medium text-[#142B35] dark:text-white">{String(item.description)}</td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {contactKey ? contactMap.get(Number(contactKey)) || '—' : '—'}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-500">
                      {item.categoryId ? catMap.get(Number(item.categoryId)) || '—' : '—'}
                    </td>
                    <td className="px-5 py-3 text-xs">
                      <span
                        className={
                          item.status === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : item.status === 'paid' || item.status === 'received'
                            ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                            : 'text-amber-600 dark:text-amber-400 font-medium'
                        }
                      >
                        {statusLabels[String(item.status)] || String(item.status)}
                      </span>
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
                        <button
                          type="button"
                          onClick={() => setDeleteId(Number(item.id))}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-xs text-slate-400">
                    Nenhum registro encontrado.
                  </td>
                </tr>
              )}
            </tbody>
            {filtered.length > 0 && (
              <tfoot>
                <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-semibold">
                  <td colSpan={5} className="px-5 py-3 text-slate-600 dark:text-slate-300">
                    Soma ({filtered.length} registro{filtered.length === 1 ? '' : 's'})
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-[#142B35] dark:text-white">
                    {formatBRL(filteredTotalCents)}
                  </td>
                  <td
                    className={`px-5 py-3 text-right font-mono-tabular ${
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
                <input required value={settleAmount} onChange={(e) => setSettleAmount(e.target.value)} className={`${inputCls} font-mono-tabular`} />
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
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        message="Você realmente deseja excluir este lançamento?"
        onConfirm={async () => {
          if (deleteId === null) return;
          await apiFetch(`${isPayable ? '/api/payables' : '/api/receivables'}/${deleteId}`, { method: 'DELETE' });
          setDeleteId(null);
          notifyToast('Registro excluído', undefined, 'success');
          void load();
        }}
      />
    </div>
  );
}
