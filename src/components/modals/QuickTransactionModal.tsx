import React, { useEffect, useState } from 'react';
import { Download, Eye, Paperclip, Trash2, Upload } from 'lucide-react';
import { apiFetch, centsToInputString, parseCurrencyToCents, todayISO } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

export type QuickActionKind = 'income' | 'expense' | 'transfer' | 'card_purchase';

interface AttachmentItem {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export function QuickTransactionModal({
  open,
  initialKind = 'expense',
  editingTx,
  onClose,
  onSaved,
}: {
  open: boolean;
  initialKind?: QuickActionKind;
  editingTx?: Record<string, unknown> | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notifyToast } = useAuth();
  const [kind, setKind] = useState<QuickActionKind>(initialKind);
  const [submitting, setSubmitting] = useState(false);

  // Reference lists
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [cards, setCards] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<
    Array<{ id: number; name: string; type: string; subcategories: Array<{ id: number; name: string }> }>
  >([]);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string }>>([]);
  const [contacts, setContacts] = useState<Array<{ id: number; name: string }>>([]);
  const [paymentMethods, setPaymentMethods] = useState<Array<{ id: number; name: string }>>([]);

  // Form fields
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [competenceDate, setCompetenceDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState(todayISO());
  const [isSettled, setIsSettled] = useState(true);
  const [settlementDate, setSettlementDate] = useState(todayISO());
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [cardId, setCardId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [contactId, setContactId] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [recurrenceType, setRecurrenceType] = useState('none');
  const [recurrenceCount, setRecurrenceCount] = useState('1');
  const [totalInstallments, setTotalInstallments] = useState('1');
  const [notes, setNotes] = useState('');

  // Attachments (positioned below observations)
  const [pendingFiles, setPendingFiles] = useState<Array<{ fileName: string; mimeType: string; sizeBytes: number; fileDataBase64: string }>>([]);
  const [savedAttachments, setSavedAttachments] = useState<AttachmentItem[]>([]);
  const [previewUrl, setPreviewUrl] = useState<{ name: string; mime: string; dataUrl: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setKind(editingTx ? (editingTx.type === 'income' ? 'income' : 'expense') : initialKind);

    void Promise.all([
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<Array<{ id: number; name: string }>>('/api/credit-cards'),
      apiFetch<Array<{ id: number; name: string; type: string; subcategories: Array<{ id: number; name: string }> }>>('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/cost-centers'),
      apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
      apiFetch<Array<{ id: number; name: string }>>('/api/payment-methods'),
    ]).then(([accs, crds, cats, ccs, conts, pms]) => {
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setCostCenters(ccs);
      setContacts(conts);
      setPaymentMethods(pms);

      if (editingTx) {
        setDescription(String(editingTx.description || ''));
        setAmountStr(centsToInputString(Number(editingTx.amountCents || 0)));
        setCompetenceDate(String(editingTx.competenceDate || todayISO()));
        setDueDate(String(editingTx.dueDate || todayISO()));
        setIsSettled(Boolean(editingTx.isSettled));
        setSettlementDate(String(editingTx.settlementDate || todayISO()));
        setAccountId(editingTx.accountId ? String(editingTx.accountId) : accs[0] ? String(accs[0].id) : '');
        setCategoryId(editingTx.categoryId ? String(editingTx.categoryId) : '');
        setSubcategoryId(editingTx.subcategoryId ? String(editingTx.subcategoryId) : '');
        setCostCenterId(editingTx.costCenterId ? String(editingTx.costCenterId) : '');
        setContactId(editingTx.contactId ? String(editingTx.contactId) : '');
        setPaymentMethodId(editingTx.paymentMethodId ? String(editingTx.paymentMethodId) : '');
        setNotes(String(editingTx.notes || ''));
        void apiFetch<AttachmentItem[]>(`/api/transactions/${editingTx.id}/attachments`).then(setSavedAttachments);
      } else {
        setDescription('');
        setAmountStr('');
        setCompetenceDate(todayISO());
        setDueDate(todayISO());
        setIsSettled(true);
        setSettlementDate(todayISO());
        setAccountId(accs[0] ? String(accs[0].id) : '');
        setToAccountId(accs[1] ? String(accs[1].id) : '');
        setCardId(crds[0] ? String(crds[0].id) : '');
        setCategoryId('');
        setSubcategoryId('');
        setCostCenterId('');
        setContactId('');
        setPaymentMethodId(pms[0] ? String(pms[0].id) : '');
        setRecurrenceType('none');
        setRecurrenceCount('1');
        setTotalInstallments('1');
        setNotes('');
        setPendingFiles([]);
        setSavedAttachments([]);
      }
    });
  }, [open, initialKind, editingTx]);

  const filteredCats = categories.filter((c) => (kind === 'income' ? c.type === 'income' : c.type === 'expense'));
  const selectedCat = filteredCats.find((c) => String(c.id) === categoryId);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const totalCount = pendingFiles.length + savedAttachments.length + files.length;
    if (totalCount > 10) {
      notifyToast('Limite de anexos', 'Máximo de 10 arquivos por lançamento.', 'warning');
      return;
    }

    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) {
        notifyToast('Arquivo muito grande', `${file.name} excede o limite de 5 MB.`, 'error');
        continue;
      }
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

      if (editingTx) {
        try {
          const uploaded = await apiFetch<AttachmentItem>(`/api/transactions/${editingTx.id}/attachments`, {
            method: 'POST',
            body: JSON.stringify({
              fileName: file.name,
              mimeType: file.type || 'application/octet-stream',
              sizeBytes: file.size,
              fileDataBase64: base64,
            }),
          });
          setSavedAttachments((prev) => [...prev, uploaded]);
        } catch (err) {
          notifyToast('Erro no anexo', err instanceof Error ? err.message : 'Falha ao enviar.', 'error');
        }
      } else {
        setPendingFiles((prev) => [
          ...prev,
          {
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            fileDataBase64: base64,
          },
        ]);
      }
    }
    e.target.value = '';
  };

  const handleDownloadSaved = async (attId: number) => {
    const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
      `/api/attachments/${attId}/download`
    );
    const link = document.createElement('a');
    link.href = `data:${data.mimeType};base64,${data.fileDataBase64}`;
    link.download = data.fileName;
    link.click();
  };

  const handlePreviewSaved = async (attId: number) => {
    const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
      `/api/attachments/${attId}/download`
    );
    setPreviewUrl({
      name: data.fileName,
      mime: data.mimeType,
      dataUrl: `data:${data.mimeType};base64,${data.fileDataBase64}`,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = parseCurrencyToCents(amountStr);
    if (amountCents <= 0) {
      notifyToast('Valor inválido', 'Informe um valor maior que zero.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (kind === 'transfer') {
        await apiFetch('/api/transfers', {
          method: 'POST',
          body: JSON.stringify({
            fromAccountId: Number(accountId),
            toAccountId: Number(toAccountId),
            amountCents,
            transferDate: competenceDate,
            description: description || 'Transferência entre contas',
          }),
        });
        notifyToast('Transferência realizada', 'Saldos atualizados sem impactar receitas/despesas.', 'success');
      } else if (kind === 'card_purchase') {
        if (!cardId) {
          notifyToast('Cartão obrigatório', 'Cadastre um cartão de crédito primeiro.', 'error');
          setSubmitting(false);
          return;
        }
        await apiFetch(`/api/credit-cards/${cardId}/purchases`, {
          method: 'POST',
          body: JSON.stringify({
            description,
            amountCents,
            totalInstallments: Number(totalInstallments || 1),
            purchaseDate: competenceDate,
            categoryId: categoryId ? Number(categoryId) : null,
            subcategoryId: subcategoryId ? Number(subcategoryId) : null,
            costCenterId: costCenterId ? Number(costCenterId) : null,
            notes,
          }),
        });
        notifyToast('Compra no cartão registrada', 'Parcelas distribuídas nas faturas correspondentes.', 'success');
      } else if (editingTx) {
        await apiFetch(`/api/transactions/${editingTx.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            description,
            amountCents,
            competenceDate,
            dueDate,
            isSettled,
            settlementDate: isSettled ? settlementDate : null,
            accountId: Number(accountId),
            categoryId: categoryId ? Number(categoryId) : null,
            subcategoryId: subcategoryId ? Number(subcategoryId) : null,
            costCenterId: costCenterId ? Number(costCenterId) : null,
            contactId: contactId ? Number(contactId) : null,
            paymentMethodId: paymentMethodId ? Number(paymentMethodId) : null,
            notes,
          }),
        });
        notifyToast('Lançamento atualizado', description, 'success');
      } else {
        if (!accountId) {
          notifyToast('Conta obrigatória', 'Cadastre uma conta bancária primeiro.', 'error');
          setSubmitting(false);
          return;
        }
        const created = await apiFetch<{ id: number } | Array<{ id: number }>>('/api/transactions', {
          method: 'POST',
          body: JSON.stringify({
            type: kind,
            description,
            amountCents,
            competenceDate,
            dueDate,
            isSettled,
            settlementDate: isSettled ? settlementDate : null,
            accountId: Number(accountId),
            categoryId: categoryId ? Number(categoryId) : null,
            subcategoryId: subcategoryId ? Number(subcategoryId) : null,
            costCenterId: costCenterId ? Number(costCenterId) : null,
            contactId: contactId ? Number(contactId) : null,
            paymentMethodId: paymentMethodId ? Number(paymentMethodId) : null,
            recurrenceType,
            recurrenceCount: Number(recurrenceCount || 1),
            totalInstallments: Number(totalInstallments || 1),
            notes,
          }),
        });

        const firstId = Array.isArray(created) ? created[0]?.id : created?.id;
        if (firstId && pendingFiles.length > 0) {
          for (const f of pendingFiles) {
            await apiFetch(`/api/transactions/${firstId}/attachments`, {
              method: 'POST',
              body: JSON.stringify(f),
            });
          }
        }
        notifyToast(
          kind === 'income' ? 'Receita registrada' : 'Despesa registrada',
          description,
          'success'
        );
      }

      onSaved();
      onClose();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Não foi possível salvar.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={
          editingTx
            ? 'Editar Lançamento'
            : kind === 'income'
            ? 'Nova Receita'
            : kind === 'expense'
            ? 'Nova Despesa'
            : kind === 'transfer'
            ? 'Nova Transferência'
            : 'Nova Compra no Cartão'
        }
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {!editingTx && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {[
                { id: 'income', label: 'Receita' },
                { id: 'expense', label: 'Despesa' },
                { id: 'transfer', label: 'Transferência' },
                { id: 'card_purchase', label: 'Compra Cartão' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setKind(t.id as QuickActionKind)}
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    kind === t.id
                      ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className={labelCls}>Descrição</label>
              <input
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={kind === 'transfer' ? 'Ex: Transferência para reserva' : 'Ex: Supermercado, Salário...'}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Valor (R$)</label>
              <input
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="0,00"
                className={`${inputCls} font-mono-tabular`}
              />
            </div>
          </div>

          {kind === 'transfer' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>Conta de origem</label>
                <select required value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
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
                <select required value={toAccountId} onChange={(e) => setToAccountId(e.target.value)} className={inputCls}>
                  <option value="">Selecione</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Data</label>
                <input type="date" value={competenceDate} onChange={(e) => setCompetenceDate(e.target.value)} className={inputCls} />
              </div>
            </div>
          ) : kind === 'card_purchase' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Cartão de crédito</label>
                  <select required value={cardId} onChange={(e) => setCardId(e.target.value)} className={inputCls}>
                    <option value="">Selecione o cartão</option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Data da compra</label>
                  <input type="date" value={competenceDate} onChange={(e) => setCompetenceDate(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Parcelas</label>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={totalInstallments}
                    onChange={(e) => setTotalInstallments(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Categoria</label>
                  <select
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setSubcategoryId('');
                    }}
                    className={inputCls}
                  >
                    <option value="">Opcional</option>
                    {filteredCats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Subcategoria</label>
                  <select value={subcategoryId} onChange={(e) => setSubcategoryId(e.target.value)} className={inputCls}>
                    <option value="">Opcional</option>
                    {(selectedCat?.subcategories || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Centro de custo</label>
                  <select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)} className={inputCls}>
                    <option value="">Opcional</option>
                    {costCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>
                        {cc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Data de competência</label>
                  <input type="date" value={competenceDate} onChange={(e) => setCompetenceDate(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Data de vencimento</label>
                  <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Liquidação</label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={isSettled}
                        onChange={(e) => setIsSettled(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Liquidado
                    </label>
                    {isSettled && (
                      <input
                        type="date"
                        value={settlementDate}
                        onChange={(e) => setSettlementDate(e.target.value)}
                        className={inputCls}
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Conta bancária</label>
                  <select required value={accountId} onChange={(e) => setAccountId(e.target.value)} className={inputCls}>
                    <option value="">Selecione a conta</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Categoria</label>
                  <select
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setSubcategoryId('');
                    }}
                    className={inputCls}
                  >
                    <option value="">Selecione</option>
                    {filteredCats.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Subcategoria</label>
                  <select value={subcategoryId} onChange={(e) => setSubcategoryId(e.target.value)} className={inputCls}>
                    <option value="">Opcional</option>
                    {(selectedCat?.subcategories || []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Forma de pagamento</label>
                  <select value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)} className={inputCls}>
                    <option value="">Selecione</option>
                    {paymentMethods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Centro de custo</label>
                  <select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)} className={inputCls}>
                    <option value="">Opcional</option>
                    {costCenters.map((cc) => (
                      <option key={cc.id} value={cc.id}>
                        {cc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Contato</label>
                  <select value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputCls}>
                    <option value="">Opcional</option>
                    {contacts.map((ct) => (
                      <option key={ct.id} value={ct.id}>
                        {ct.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {!editingTx && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                  <div>
                    <label className={labelCls}>Recorrência</label>
                    <select value={recurrenceType} onChange={(e) => setRecurrenceType(e.target.value)} className={inputCls}>
                      <option value="none">Lançamento único</option>
                      <option value="weekly">Semanal</option>
                      <option value="monthly">Mensal</option>
                      <option value="yearly">Anual</option>
                    </select>
                  </div>
                  {recurrenceType !== 'none' && (
                    <div>
                      <label className={labelCls}>Repetições</label>
                      <input
                        type="number"
                        min={2}
                        max={60}
                        value={recurrenceCount}
                        onChange={(e) => setRecurrenceCount(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  )}
                  {recurrenceType === 'none' && (
                    <div>
                      <label className={labelCls}>Parcelamento em conta</label>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={totalInstallments}
                        onChange={(e) => setTotalInstallments(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Observations */}
          <div>
            <label className={labelCls}>Observações</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Detalhes adicionais deste lançamento..."
              className={inputCls}
            />
          </div>

          {/* Financial Attachments positioned below Observations */}
          {(kind === 'income' || kind === 'expense') && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" />
                  Anexos financeiros ({savedAttachments.length + pendingFiles.length}/10 · máx. 5 MB)
                </span>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-100 dark:bg-slate-800 text-[#142B35] dark:text-slate-200 hover:bg-slate-200 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Anexar arquivo
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png,.xml,.xls,.xlsx,.doc,.docx,.ofx,.txt,.zip"
                    onChange={handleFilePick}
                    className="hidden"
                  />
                </label>
              </div>

              {(savedAttachments.length > 0 || pendingFiles.length > 0) && (
                <div className="space-y-1.5">
                  {savedAttachments.map((att) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                        {att.fileName} · {(att.sizeBytes / 1024).toFixed(0)} KB
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handlePreviewSaved(att.id)}
                          className="p-1 text-slate-500 hover:text-[#142B35] dark:hover:text-white cursor-pointer"
                          title="Pré-visualizar"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadSaved(att.id)}
                          className="p-1 text-slate-500 hover:text-[#142B35] dark:hover:text-white cursor-pointer"
                          title="Baixar"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/attachments/${att.id}`, { method: 'DELETE' });
                            setSavedAttachments((prev) => prev.filter((x) => x.id !== att.id));
                          }}
                          className="p-1 text-red-500 hover:text-red-700 cursor-pointer"
                          title="Excluir anexo"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingFiles.map((pf, idx) => (
                    <div
                      key={`${pf.fileName}_${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-200">
                        {pf.fileName} · {(pf.sizeBytes / 1024).toFixed(0)} KB
                      </span>
                      <button
                        type="button"
                        onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Salvando...' : editingTx ? 'Salvar alterações' : 'Salvar lançamento'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={previewUrl !== null}
        onClose={() => setPreviewUrl(null)}
        title={previewUrl?.name || 'Pré-visualização'}
        maxWidth="max-w-3xl"
      >
        {previewUrl && (
          <div className="space-y-3">
            {previewUrl.mime.startsWith('image/') ? (
              <img src={previewUrl.dataUrl} alt={previewUrl.name} className="max-h-[70vh] mx-auto rounded-lg" />
            ) : previewUrl.mime === 'application/pdf' ? (
              <iframe src={previewUrl.dataUrl} title={previewUrl.name} className="w-full h-[65vh] rounded-lg border" />
            ) : (
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Pré-visualização direta disponível para imagens e PDFs. Utilize o botão de download para abrir este arquivo.
              </p>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
