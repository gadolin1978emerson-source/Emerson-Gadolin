import React, { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Lock, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { apiFetch, formatBRL, formatDateBR, parseCurrencyToCents, todayISO } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

interface InvoiceItem {
  id: number;
  referenceMonth: string;
  closingDate: string;
  dueDate: string;
  status: string;
  totalCents: number;
  paidCents: number;
  installments: Array<{
    id: number;
    description: string;
    installmentNumber: number;
    totalInstallments: number;
    amountCents: number;
    purchaseDate: string;
    status: string;
  }>;
}

interface CardItem {
  id: number;
  name: string;
  issuerBank: string;
  brand: string;
  limitTotalCents: number;
  usedLimitCents: number;
  availableLimitCents: number;
  closingDay: number;
  dueDay: number;
  paymentAccountId: number | null;
  color: string;
  isClosingDue: boolean;
  currentInvoice: InvoiceItem | null;
  invoices: InvoiceItem[];
}

export function CreditCardsView({ initialTab = 'cards' }: { initialTab?: 'cards' | 'invoices' | 'installments' }) {
  const { realtimeTick, notifyToast } = useAuth();
  const [tab, setTab] = useState<'cards' | 'invoices' | 'installments'>(initialTab);
  const [cards, setCards] = useState<CardItem[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string; type: string }>>([]);

  const [selectedCardId, setSelectedCardId] = useState<number | null>(null);
  const [cardModal, setCardModal] = useState(false);
  const [purchaseModal, setPurchaseModal] = useState(false);
  const [payInvoiceModal, setPayInvoiceModal] = useState<InvoiceItem | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [deleteCardId, setDeleteCardId] = useState<number | null>(null);

  // Card form
  const [cName, setCName] = useState('');
  const [cBank, setCBank] = useState('');
  const [cBrand, setCBrand] = useState('mastercard');
  const [cLimit, setCLimit] = useState('5000,00');
  const [cClosing, setCClosing] = useState('25');
  const [cDue, setCDue] = useState('5');
  const [cAccId, setCAccId] = useState('');
  const [cColor, setCColor] = useState('#142B35');

  // Purchase form
  const [pCardId, setPCardId] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pAmount, setPAmount] = useState('');
  const [pInstallments, setPInstallments] = useState('1');
  const [pDate, setPDate] = useState(todayISO());
  const [pCategoryId, setPCategoryId] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const [crds, accs, cats] = await Promise.all([
      apiFetch<CardItem[]>('/api/credit-cards'),
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories'),
    ]);
    setCards(crds);
    setAccounts(accs);
    setCategories(cats.filter((c) => c.type === 'expense'));
    if (crds[0] && !selectedCardId) setSelectedCardId(crds[0].id);
    if (crds[0] && !pCardId) setPCardId(String(crds[0].id));
    if (accs[0] && !cAccId) setCAccId(String(accs[0].id));
    if (accs[0] && !payAccountId) setPayAccountId(String(accs[0].id));
  };

  useEffect(() => {
    void load();
  }, [realtimeTick]);

  const handleCreateCard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/credit-cards', {
        method: 'POST',
        body: JSON.stringify({
          name: cName,
          issuerBank: cBank,
          brand: cBrand,
          limitTotalCents: parseCurrencyToCents(cLimit),
          closingDay: Number(cClosing),
          dueDay: Number(cDue),
          paymentAccountId: cAccId ? Number(cAccId) : null,
          color: cColor,
        }),
      });
      notifyToast('Cartão cadastrado!', cName, 'success');
      setCardModal(false);
      setCName('');
      setCBank('');
      void load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Erro ao criar cartão.', 'error');
    }
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(`/api/credit-cards/${pCardId}/purchases`, {
        method: 'POST',
        body: JSON.stringify({
          description: pDesc,
          amountCents: parseCurrencyToCents(pAmount),
          totalInstallments: Number(pInstallments || 1),
          purchaseDate: pDate,
          categoryId: pCategoryId ? Number(pCategoryId) : null,
        }),
      });
      notifyToast('Compra registrada no cartão', `${pDesc} (${pInstallments}x)`, 'success');
      setPurchaseModal(false);
      setPDesc('');
      setPAmount('');
      setPInstallments('1');
      void load();
    } catch (err) {
      notifyToast('Erro na compra', err instanceof Error ? err.message : '', 'error');
    }
  };

  const handleCloseInvoice = async (invoiceId: number) => {
    try {
      await apiFetch(`/api/credit-cards/invoices/${invoiceId}/close`, { method: 'POST' });
      notifyToast('Fatura fechada', 'A fatura foi encerrada e está pronta para pagamento.', 'success');
      void load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Falha ao fechar fatura.', 'error');
    }
  };

  const handlePayInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payInvoiceModal) return;
    try {
      await apiFetch(`/api/credit-cards/invoices/${payInvoiceModal.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ accountId: Number(payAccountId), paymentDate: todayISO() }),
      });
      notifyToast('Fatura paga com sucesso!', 'Saldo bancário e limite do cartão atualizados.', 'success');
      setPayInvoiceModal(null);
      void load();
    } catch (err) {
      notifyToast('Erro no pagamento', err instanceof Error ? err.message : '', 'error');
    }
  };

  const activeCard = cards.find((c) => c.id === selectedCardId) || cards[0] || null;
  const allInstallments = cards.flatMap((c) =>
    c.invoices.flatMap((inv) =>
      inv.installments.map((inst) => ({
        ...inst,
        cardName: c.name,
        referenceMonth: inv.referenceMonth,
        dueDate: inv.dueDate,
      }))
    )
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Cartões de Crédito & Faturas
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Controle de limites, parcelamentos automáticos, fechamento de fatura e pagamento sem duplicidade
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPurchaseModal(true)} disabled={cards.length === 0}>
            <ShoppingBag className="w-4 h-4" />
            Nova compra no cartão
          </Button>
          <Button size="sm" onClick={() => setCardModal(true)}>
            <Plus className="w-4 h-4" />
            Novo cartão
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg w-fit">
        {[
          { id: 'cards', label: 'Cartões' },
          { id: 'invoices', label: 'Faturas' },
          { id: 'installments', label: 'Parcelamentos futuros' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              tab === t.id
                ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {cards.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <CreditCard className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="text-sm text-slate-500">Nenhum cartão de crédito cadastrado.</p>
          <Button onClick={() => setCardModal(true)}>Cadastrar primeiro cartão</Button>
        </Card>
      ) : tab === 'cards' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Card list with individual Fechar Cartão button */}
          <div className="space-y-4">
            {cards.map((card) => {
              const pct = card.limitTotalCents > 0 ? Math.min(100, (card.usedLimitCents / card.limitTotalCents) * 100) : 0;
              const isSelected = activeCard?.id === card.id;
              return (
                <Card
                  key={card.id}
                  className={`p-5 space-y-4 cursor-pointer transition-colors ${
                    isSelected ? 'ring-2 ring-[#D6B45B]' : ''
                  }`}
                >
                  <div onClick={() => setSelectedCardId(card.id)} className="space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="font-display font-bold text-[#142B35] dark:text-white">{card.name}</p>
                        <p className="text-xs text-slate-500">
                          {card.issuerBank} · {card.brand.toUpperCase()} · Fecha dia {card.closingDay} / Vence dia {card.dueDay}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteCardId(card.id);
                        }}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-500">Utilizado: <strong className="font-mono-tabular text-[#142B35] dark:text-white">{formatBRL(card.usedLimitCents)}</strong></span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-mono-tabular">
                          Disponível: {formatBRL(card.availableLimitCents)}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div className="h-full bg-[#142B35] dark:bg-[#D6B45B]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </div>

                  {/* Per-card Fechar Fatura / Pagar Fatura buttons */}
                  {card.currentInvoice && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs">
                        <span className="text-slate-400">Fatura {card.currentInvoice.referenceMonth}:</span>{' '}
                        <strong className="font-mono-tabular text-[#142B35] dark:text-white">
                          {formatBRL(card.currentInvoice.totalCents)}
                        </strong>
                      </div>
                      <div className="flex gap-1.5">
                        {card.currentInvoice.status === 'open' && (
                          <Button
                            size="sm"
                            variant={card.isClosingDue ? 'gold' : 'secondary'}
                            onClick={() => handleCloseInvoice(card.currentInvoice!.id)}
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Fechar Cartão?
                          </Button>
                        )}
                        {card.currentInvoice.status !== 'paid' && card.currentInvoice.totalCents > 0 && (
                          <Button size="sm" variant="primary" onClick={() => setPayInvoiceModal(card.currentInvoice!)}>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Pagar fatura
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>

          {/* Individual Card Panel */}
          <div className="lg:col-span-2 space-y-4">
            {activeCard && (
              <Card className="p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                  <div>
                    <h2 className="text-lg font-display font-bold text-[#142B35] dark:text-white">
                      Painel do Cartão — {activeCard.name}
                    </h2>
                    <p className="text-xs text-slate-500">
                      Limite total: {formatBRL(activeCard.limitTotalCents)} · Fechamento dia {activeCard.closingDay} · Vencimento dia {activeCard.dueDay}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setPCardId(String(activeCard.id));
                      setPurchaseModal(true);
                    }}
                  >
                    <Plus className="w-4 h-4" />
                    Lançar compra
                  </Button>
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#142B35] dark:text-white">Faturas do cartão</h3>
                  {activeCard.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-sm text-[#142B35] dark:text-white">
                            Fatura {inv.referenceMonth} ·{' '}
                            <span
                              className={
                                inv.status === 'paid'
                                  ? 'text-emerald-600'
                                  : inv.status === 'closed'
                                  ? 'text-amber-600'
                                  : 'text-slate-500'
                              }
                            >
                              {inv.status === 'paid' ? 'Paga' : inv.status === 'closed' ? 'Fechada' : 'Aberta'}
                            </span>
                          </p>
                          <p className="text-xs text-slate-500">
                            Fechamento: {formatDateBR(inv.closingDate)} · Vencimento: {formatDateBR(inv.dueDate)}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-base font-display font-bold font-mono-tabular text-[#142B35] dark:text-white">
                            {formatBRL(inv.totalCents)}
                          </span>
                          {inv.status === 'open' && (
                            <Button size="sm" variant="secondary" onClick={() => handleCloseInvoice(inv.id)}>
                              Fechar Cartão?
                            </Button>
                          )}
                          {inv.status !== 'paid' && inv.totalCents > 0 && (
                            <Button size="sm" variant="primary" onClick={() => setPayInvoiceModal(inv)}>
                              Pagar fatura
                            </Button>
                          )}
                        </div>
                      </div>

                      {inv.installments.length > 0 && (
                        <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-1.5">
                          {inv.installments.map((inst) => (
                            <div key={inst.id} className="flex items-center justify-between text-xs">
                              <span className="text-slate-600 dark:text-slate-300">
                                {formatDateBR(inst.purchaseDate)} · {inst.description}
                              </span>
                              <span className="font-mono-tabular font-medium text-[#142B35] dark:text-white">
                                {formatBRL(inst.amountCents)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </div>
      ) : tab === 'invoices' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.flatMap((c) =>
            c.invoices.map((inv) => (
              <Card key={inv.id} className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-[#142B35] dark:text-white">
                      {c.name} · Fatura {inv.referenceMonth}
                    </p>
                    <p className="text-xs text-slate-500">
                      Vencimento: {formatDateBR(inv.dueDate)} ·{' '}
                      {inv.status === 'paid' ? 'Paga' : inv.status === 'closed' ? 'Fechada' : 'Aberta'}
                    </p>
                  </div>
                  <span className="text-lg font-display font-bold font-mono-tabular text-[#142B35] dark:text-white">
                    {formatBRL(inv.totalCents)}
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  {inv.status === 'open' && (
                    <Button size="sm" variant="secondary" onClick={() => handleCloseInvoice(inv.id)}>
                      Fechar Cartão?
                    </Button>
                  )}
                  {inv.status !== 'paid' && inv.totalCents > 0 && (
                    <Button size="sm" variant="primary" onClick={() => setPayInvoiceModal(inv)}>
                      Pagar fatura
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <th className="px-5 py-3 font-medium">Cartão</th>
                  <th className="px-5 py-3 font-medium">Fatura</th>
                  <th className="px-5 py-3 font-medium">Compra</th>
                  <th className="px-5 py-3 font-medium">Parcela</th>
                  <th className="px-5 py-3 font-medium">Vencimento</th>
                  <th className="px-5 py-3 font-medium text-right">Valor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {allInstallments.map((inst) => (
                  <tr key={inst.id}>
                    <td className="px-5 py-3 text-xs font-medium text-[#142B35] dark:text-white">{inst.cardName}</td>
                    <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">{inst.referenceMonth}</td>
                    <td className="px-5 py-3 font-medium">{inst.description}</td>
                    <td className="px-5 py-3 text-xs font-mono-tabular">
                      {inst.installmentNumber}/{inst.totalInstallments}
                    </td>
                    <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">{formatDateBR(inst.dueDate)}</td>
                    <td className="px-5 py-3 text-right font-mono-tabular font-semibold">{formatBRL(inst.amountCents)}</td>
                  </tr>
                ))}
                {allInstallments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-400">
                      Nenhuma compra ou parcela lançada nos cartões.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* New Card Modal */}
      <Modal open={cardModal} onClose={() => setCardModal(false)} title="Cadastrar Cartão de Crédito">
        <form onSubmit={handleCreateCard} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Nome do cartão</label>
              <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Ex: Nubank Ultravioleta" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Banco emissor</label>
              <input required value={cBank} onChange={(e) => setCBank(e.target.value)} placeholder="Ex: Nubank" className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Bandeira</label>
              <select value={cBrand} onChange={(e) => setCBrand(e.target.value)} className={inputCls}>
                <option value="mastercard">Mastercard</option>
                <option value="visa">Visa</option>
                <option value="elo">Elo</option>
                <option value="amex">American Express</option>
                <option value="hipercard">Hipercard</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Limite total (R$)</label>
              <input required value={cLimit} onChange={(e) => setCLimit(e.target.value)} className={`${inputCls} font-mono-tabular`} />
            </div>
            <div>
              <label className={labelCls}>Conta de pagamento</label>
              <select value={cAccId} onChange={(e) => setCAccId(e.target.value)} className={inputCls}>
                <option value="">Selecionar depois</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Dia de fechamento</label>
              <input type="number" min={1} max={31} required value={cClosing} onChange={(e) => setCClosing(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Dia de vencimento</label>
              <input type="number" min={1} max={31} required value={cDue} onChange={(e) => setCDue(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Cor</label>
              <input type="color" value={cColor} onChange={(e) => setCColor(e.target.value)} className="w-full h-9 rounded-lg border border-slate-300 cursor-pointer" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCardModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Salvar cartão</Button>
          </div>
        </form>
      </Modal>

      {/* Purchase Modal */}
      <Modal open={purchaseModal} onClose={() => setPurchaseModal(false)} title="Nova Compra no Cartão">
        <form onSubmit={handleCreatePurchase} className="space-y-4">
          <div>
            <label className={labelCls}>Cartão</label>
            <select required value={pCardId} onChange={(e) => setPCardId(e.target.value)} className={inputCls}>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Disp: {formatBRL(c.availableLimitCents)})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Descrição da compra</label>
              <input required value={pDesc} onChange={(e) => setPDesc(e.target.value)} placeholder="Ex: Notebook" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Valor total (R$)</label>
              <input required value={pAmount} onChange={(e) => setPAmount(e.target.value)} placeholder="0,00" className={`${inputCls} font-mono-tabular`} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Parcelas</label>
              <input type="number" min={1} max={48} value={pInstallments} onChange={(e) => setPInstallments(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Data da compra</label>
              <input type="date" value={pDate} onChange={(e) => setPDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Categoria</label>
              <select value={pCategoryId} onChange={(e) => setPCategoryId(e.target.value)} className={inputCls}>
                <option value="">Opcional</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPurchaseModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Registrar compra</Button>
          </div>
        </form>
      </Modal>

      {/* Pay Invoice Modal */}
      <Modal
        open={payInvoiceModal !== null}
        onClose={() => setPayInvoiceModal(null)}
        title={`Pagar Fatura ${payInvoiceModal?.referenceMonth || ''}`}
      >
        {payInvoiceModal && (
          <form onSubmit={handlePayInvoice} className="space-y-4">
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-sm flex justify-between">
              <span>Valor total da fatura</span>
              <strong className="font-mono-tabular text-[#142B35] dark:text-white">
                {formatBRL(payInvoiceModal.totalCents)}
              </strong>
            </div>
            <div>
              <label className={labelCls}>Conta bancária para débito</label>
              <select required value={payAccountId} onChange={(e) => setPayAccountId(e.target.value)} className={inputCls}>
                <option value="">Selecione</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 mt-1">
                Será lançada uma única saída na conta bancária selecionada, evitando duplicidade de despesas.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPayInvoiceModal(null)}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary">
                Confirmar pagamento da fatura
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteCardId !== null}
        onClose={() => setDeleteCardId(null)}
        message="Você realmente deseja excluir este cartão de crédito e suas faturas?"
        onConfirm={async () => {
          if (deleteCardId === null) return;
          await apiFetch(`/api/credit-cards/${deleteCardId}`, { method: 'DELETE' });
          setDeleteCardId(null);
          notifyToast('Cartão excluído', undefined, 'success');
          void load();
        }}
      />
    </div>
  );
}
