import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Download,
  Edit2,
  Eye,
  FileText,
  Lock,
  Paperclip,
  Plus,
  ShoppingBag,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  apiFetch,
  formatBRL,
  formatDateBR,
  parseCurrencyToCents,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, ConfirmDialog, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';
import { AttachmentPreviewModal, type PreviewAttachmentItem } from '../modals/AttachmentPreviewModal.tsx';

interface CardAttachmentItem {
  id: number;
  creditCardId: number;
  invoiceId: number | null;
  attachmentCategory: 'document' | 'invoice';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

interface CardInstallmentItem {
  id: number;
  creditCardId?: number;
  invoiceId: number;
  purchaseGroupId: string;
  description: string;
  installmentNumber: number;
  totalInstallments: number;
  amountCents: number;
  purchaseDate: string;
  categoryId: number | null;
  subcategoryId: number | null;
  costCenterId: number | null;
  notes: string | null;
  status: string;
}

interface InvoiceItem {
  id: number;
  referenceMonth: string;
  closingDate: string;
  dueDate: string;
  status: string;
  totalCents: number;
  paidCents: number;
  installments: CardInstallmentItem[];
  attachments?: CardAttachmentItem[];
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
  attachments?: CardAttachmentItem[];
}

interface EditInstallmentPayload {
  description: string;
  amountCents: number;
  purchaseDate: string;
  categoryId: number | null;
  subcategoryId: number | null;
  costCenterId: number | null;
  notes: string | null;
}

const MAX_CARD_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function CreditCardsView({ initialTab = 'cards' }: { initialTab?: 'cards' | 'invoices' | 'installments' }) {
  const { realtimeTick, notifyToast } = useAuth();
  const [tab, setTab] = useState<'cards' | 'invoices' | 'installments'>(initialTab);
  const [cards, setCards] = useState<CardItem[]>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [categories, setCategories] = useState<
    Array<{ id: number; name: string; type: string; subcategories?: Array<{ id: number; name: string }> }>
  >([]);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string }>>([]);

  const [selectedCardId, setSelectedCardId] = useState<number | null>(null);
  const [cardModal, setCardModal] = useState(false);
  const [purchaseModal, setPurchaseModal] = useState(false);
  const [payInvoiceModal, setPayInvoiceModal] = useState<InvoiceItem | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [deleteCardId, setDeleteCardId] = useState<number | null>(null);

  // Edit / Delete invoice expense (installment) state
  const [editModalInst, setEditModalInst] = useState<CardInstallmentItem | null>(null);
  const [eDesc, setEDesc] = useState('');
  const [eAmount, setEAmount] = useState('');
  const [eDate, setEDate] = useState('');
  const [eCategoryId, setECategoryId] = useState('');
  const [eSubcategoryId, setESubcategoryId] = useState('');
  const [eCostCenterId, setECostCenterId] = useState('');
  const [eNotes, setENotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editScopePrompt, setEditScopePrompt] = useState<{
    installment: CardInstallmentItem;
    followingCount: number;
    payload: EditInstallmentPayload;
  } | null>(null);
  const [deleteSingleInst, setDeleteSingleInst] = useState<CardInstallmentItem | null>(null);
  const [deleteScopePrompt, setDeleteScopePrompt] = useState<{
    installment: CardInstallmentItem;
    followingCount: number;
  } | null>(null);
  const [deletingInst, setDeletingInst] = useState(false);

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

  // Attachments state (documents & invoices up to 10 MB)
  const [attCategory, setAttCategory] = useState<'document' | 'invoice'>('invoice');
  const [attInvoiceId, setAttInvoiceId] = useState('');
  const [uploadingAtt, setUploadingAtt] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewItems, setPreviewItems] = useState<PreviewAttachmentItem[]>([]);
  const [previewInitialIdx, setPreviewInitialIdx] = useState(0);
  const panelFileInputRef = useRef<HTMLInputElement | null>(null);
  const invoiceQuickInputRef = useRef<HTMLInputElement | null>(null);
  const quickTargetRef = useRef<{ cardId: number; invoiceId: number | null; category: 'document' | 'invoice' } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const [crds, accs, cats, ccs] = await Promise.all([
      apiFetch<CardItem[]>('/api/credit-cards'),
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<
        Array<{ id: number; name: string; type: string; subcategories?: Array<{ id: number; name: string }> }>
      >('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/cost-centers'),
    ]);
    setCards(crds);
    setAccounts(accs);
    setCategories(sortCategoriesAlphabetical(cats.filter((c) => c.type === 'expense')));
    setCostCenters(ccs);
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

  const countFollowingUnpaidInstallments = (inst: CardInstallmentItem): number => {
    if (!inst.purchaseGroupId || inst.totalInstallments <= 1) return 0;
    let count = 0;
    for (const card of cards) {
      for (const inv of card.invoices) {
        for (const candidate of inv.installments) {
          if (
            candidate.purchaseGroupId === inst.purchaseGroupId &&
            candidate.installmentNumber > inst.installmentNumber &&
            candidate.status !== 'paid' &&
            inv.status !== 'paid'
          ) {
            count++;
          }
        }
      }
    }
    return count;
  };

  const handleOpenEditInstallment = (inst: CardInstallmentItem) => {
    setEditModalInst(inst);
    setEDesc(inst.description);
    setEAmount((inst.amountCents / 100).toFixed(2).replace('.', ','));
    setEDate(inst.purchaseDate);
    setECategoryId(inst.categoryId ? String(inst.categoryId) : '');
    setESubcategoryId(inst.subcategoryId ? String(inst.subcategoryId) : '');
    setECostCenterId(inst.costCenterId ? String(inst.costCenterId) : '');
    setENotes(inst.notes || '');
  };

  const executeUpdateInstallment = async (
    installmentId: number,
    payload: EditInstallmentPayload,
    scope: 'single' | 'following'
  ) => {
    setSavingEdit(true);
    try {
      const result = await apiFetch<{ updatedCount: number }>(`/api/credit-cards/installments/${installmentId}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...payload, scope }),
      });
      notifyToast(
        scope === 'following' && result.updatedCount > 1
          ? 'Parcelas atualizadas'
          : 'Despesa da fatura atualizada',
        scope === 'following' && result.updatedCount > 1
          ? `${result.updatedCount} parcelas foram atualizadas e os totais das faturas recalculados.`
          : 'Valor e total da fatura recalculados.',
        'success'
      );
      setEditScopePrompt(null);
      setEditModalInst(null);
      await load();
    } catch (err) {
      notifyToast('Erro ao editar despesa', err instanceof Error ? err.message : 'Falha ao atualizar parcela.', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSubmitEditInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalInst) return;
    const description = eDesc.trim();
    const amountCents = parseCurrencyToCents(eAmount);
    if (!description) {
      notifyToast('Descrição obrigatória', 'Informe a descrição da despesa.', 'error');
      return;
    }
    if (amountCents <= 0) {
      notifyToast('Valor inválido', 'O valor da parcela deve ser maior que zero.', 'error');
      return;
    }

    const payload: EditInstallmentPayload = {
      description,
      amountCents,
      purchaseDate: eDate,
      categoryId: eCategoryId ? Number(eCategoryId) : null,
      subcategoryId: eSubcategoryId ? Number(eSubcategoryId) : null,
      costCenterId: eCostCenterId ? Number(eCostCenterId) : null,
      notes: eNotes.trim() ? eNotes.trim() : null,
    };

    const followingCount = countFollowingUnpaidInstallments(editModalInst);
    if (followingCount > 0) {
      setEditScopePrompt({
        installment: editModalInst,
        followingCount,
        payload,
      });
      return;
    }

    await executeUpdateInstallment(editModalInst.id, payload, 'single');
  };

  const handleRequestDeleteInstallment = (inst: CardInstallmentItem) => {
    const followingCount = countFollowingUnpaidInstallments(inst);
    if (followingCount > 0) {
      setDeleteScopePrompt({ installment: inst, followingCount });
    } else {
      setDeleteSingleInst(inst);
    }
  };

  const executeDeleteInstallment = async (installmentId: number, scope: 'single' | 'following') => {
    setDeletingInst(true);
    try {
      const result = await apiFetch<{ deletedCount: number }>(
        `/api/credit-cards/installments/${installmentId}?scope=${scope}`,
        { method: 'DELETE' }
      );
      notifyToast(
        scope === 'following' && result.deletedCount > 1
          ? 'Parcelas excluídas'
          : 'Despesa excluída da fatura',
        scope === 'following' && result.deletedCount > 1
          ? `${result.deletedCount} parcelas removidas e faturas recalculadas.`
          : 'Total da fatura e limite do cartão atualizados.',
        'success'
      );
      setDeleteSingleInst(null);
      setDeleteScopePrompt(null);
      await load();
    } catch (err) {
      notifyToast('Erro ao excluir despesa', err instanceof Error ? err.message : 'Falha ao excluir parcela.', 'error');
    } finally {
      setDeletingInst(false);
    }
  };

  const activeCard = cards.find((c) => c.id === selectedCardId) || cards[0] || null;
  const activeCardAttachments = activeCard?.attachments || [];

  useEffect(() => {
    if (activeCard?.currentInvoice?.id) {
      setAttInvoiceId(String(activeCard.currentInvoice.id));
    } else if (activeCard?.invoices[0]?.id) {
      setAttInvoiceId(String(activeCard.invoices[0].id));
    } else {
      setAttInvoiceId('');
    }
  }, [activeCard?.id]);

  const formatFileSize = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  const uploadCardAttachments = async (
    files: FileList | null,
    targetCardId: number,
    category: 'document' | 'invoice',
    invoiceId: number | null
  ) => {
    if (!files || files.length === 0) return;
    setUploadingAtt(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > MAX_CARD_ATTACHMENT_BYTES) {
          notifyToast('Arquivo excede 10 MB', `${file.name} possui mais de 10 MB permitidos.`, 'error');
          continue;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Falha ao ler arquivo.'));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        await apiFetch(`/api/credit-cards/${targetCardId}/attachments`, {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            fileDataBase64: base64,
            attachmentCategory: category,
            invoiceId: category === 'invoice' ? invoiceId : null,
          }),
        });
        notifyToast(
          category === 'invoice' ? 'Fatura anexada' : 'Documento anexado',
          file.name,
          'success'
        );
      }
      await load();
    } catch (err) {
      notifyToast('Erro no anexo', err instanceof Error ? err.message : 'Não foi possível anexar arquivo.', 'error');
    } finally {
      setUploadingAtt(false);
    }
  };

  const handleOpenPreview = (list: CardAttachmentItem[], initialIndex: number) => {
    setPreviewItems(
      list.map((att) => ({
        key: `cc_att_${att.id}`,
        id: att.id,
        name: att.fileName,
        mime: att.mimeType,
        sizeBytes: att.sizeBytes,
      }))
    );
    setPreviewInitialIdx(initialIndex);
    setPreviewOpen(true);
  };

  const handleLoadAttachmentData = async (item: PreviewAttachmentItem) => {
    const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
      `/api/credit-cards/attachments/${item.id}/download`
    );
    return {
      name: data.fileName,
      mime: data.mimeType,
      dataUrl: `data:${data.mimeType};base64,${data.fileDataBase64}`,
    };
  };

  const handleDownloadCardAttachment = async (attId: number) => {
    try {
      const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
        `/api/credit-cards/attachments/${attId}/download`
      );
      const a = document.createElement('a');
      a.href = `data:${data.mimeType};base64,${data.fileDataBase64}`;
      a.download = data.fileName;
      a.click();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Falha ao baixar anexo.', 'error');
    }
  };

  const handleDeleteCardAttachment = async (attId: number, fileName: string) => {
    try {
      await apiFetch(`/api/credit-cards/attachments/${attId}`, { method: 'DELETE' });
      notifyToast('Anexo excluído', fileName, 'default');
      await load();
    } catch (err) {
      notifyToast('Erro', err instanceof Error ? err.message : 'Falha ao excluir anexo.', 'error');
    }
  };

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

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                      <Paperclip className="w-3.5 h-3.5 text-[#B48E2E] dark:text-[#D6B45B]" />
                      {(card.attachments || []).length} anexo(s) · máx. 10 MB
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCardId(card.id);
                        quickTargetRef.current = {
                          cardId: card.id,
                          invoiceId: card.currentInvoice?.id ?? null,
                          category: 'invoice',
                        };
                        invoiceQuickInputRef.current?.click();
                      }}
                      className="inline-flex items-center gap-1 font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      Anexar doc/fatura
                    </button>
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

                {/* Card Documents & Invoice Attachments (Max 10 MB) */}
                <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/35 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#142B35] dark:text-white flex items-center gap-2">
                        <Paperclip className="w-4 h-4 text-[#B48E2E] dark:text-[#D6B45B]" />
                        Documentos & Faturas Anexadas
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Anexe faturas do cartão ou documentos do contrato (limite máximo de 10 MB por arquivo)
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={uploadingAtt}
                      onClick={() => panelFileInputRef.current?.click()}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAtt ? 'Enviando...' : 'Anexar arquivo'}
                    </Button>
                    <input
                      ref={panelFileInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.jpg,.jpeg,.png,.xml,.xls,.xlsx,.doc,.docx,.ofx,.txt,.zip"
                      className="hidden"
                      onChange={(e) => {
                        void uploadCardAttachments(
                          e.target.files,
                          activeCard.id,
                          attCategory,
                          attCategory === 'invoice' && attInvoiceId ? Number(attInvoiceId) : null
                        );
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Tipo de anexo</label>
                      <select
                        value={attCategory}
                        onChange={(e) => setAttCategory(e.target.value as 'document' | 'invoice')}
                        className={`${inputCls} py-1.5 text-xs`}
                      >
                        <option value="invoice">Fatura do cartão</option>
                        <option value="document">Documento do cartão</option>
                      </select>
                    </div>
                    {attCategory === 'invoice' && (
                      <div>
                        <label className={labelCls}>Vincular à fatura</label>
                        <select
                          value={attInvoiceId}
                          onChange={(e) => setAttInvoiceId(e.target.value)}
                          className={`${inputCls} py-1.5 text-xs`}
                        >
                          <option value="">Geral (todas as faturas)</option>
                          {activeCard.invoices.map((inv) => (
                            <option key={inv.id} value={inv.id}>
                              Fatura {inv.referenceMonth} (Venc: {formatDateBR(inv.dueDate)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {activeCardAttachments.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {activeCardAttachments.map((att, idx) => {
                        const linkedInv = att.invoiceId
                          ? activeCard.invoices.find((i) => i.id === att.invoiceId)
                          : null;
                        return (
                          <div
                            key={att.id}
                            className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="w-4 h-4 text-[#142B35] dark:text-[#D6B45B] shrink-0" />
                              <div className="min-w-0">
                                <p className="font-medium text-[#142B35] dark:text-white truncate">{att.fileName}</p>
                                <p className="text-[11px] text-slate-400">
                                  {att.attachmentCategory === 'invoice'
                                    ? linkedInv
                                      ? `Fatura ${linkedInv.referenceMonth}`
                                      : 'Fatura do cartão'
                                    : 'Documento'}{' '}
                                  · {formatFileSize(att.sizeBytes)}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleOpenPreview(activeCardAttachments, idx)}
                                className="p-1.5 rounded text-slate-500 hover:text-[#142B35] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Visualizar (80% tela)"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadCardAttachment(att.id)}
                                className="p-1.5 rounded text-slate-500 hover:text-[#142B35] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Baixar anexo"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteCardAttachment(att.id, att.fileName)}
                                className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                title="Excluir anexo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 text-center py-2">
                      Nenhum documento ou fatura anexada a este cartão ainda.
                    </p>
                  )}
                </div>

                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-[#142B35] dark:text-white">Faturas do cartão</h3>
                  {activeCard.invoices.map((inv) => {
                    const invAttachments = inv.attachments || [];
                    return (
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
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-base font-display font-bold font-mono-tabular text-[#142B35] dark:text-white mr-1">
                              {formatBRL(inv.totalCents)}
                            </span>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                quickTargetRef.current = {
                                  cardId: activeCard.id,
                                  invoiceId: inv.id,
                                  category: 'invoice',
                                };
                                invoiceQuickInputRef.current?.click();
                              }}
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                              Anexar fatura
                            </Button>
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

                        {invAttachments.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {invAttachments.map((att, idx) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() => handleOpenPreview(invAttachments, idx)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] text-[#142B35] dark:text-slate-200 cursor-pointer"
                              >
                                <Paperclip className="w-3 h-3 text-[#B48E2E] dark:text-[#D6B45B]" />
                                <span className="max-w-44 truncate">{att.fileName}</span>
                                <span className="text-slate-400">({formatFileSize(att.sizeBytes)})</span>
                              </button>
                            ))}
                          </div>
                        )}

                        {inv.installments.length > 0 && (
                          <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-1.5">
                            {inv.installments.map((inst) => {
                              const isLocked = inst.status === 'paid' || inv.status === 'paid';
                              return (
                                <div
                                  key={inst.id}
                                  className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                >
                                  <div className="min-w-0 flex-1">
                                    <span className="text-slate-600 dark:text-slate-300 truncate block">
                                      {formatDateBR(inst.purchaseDate)} · {inst.description}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="font-mono-tabular font-medium text-[#142B35] dark:text-white mr-1">
                                      {formatBRL(inst.amountCents)}
                                    </span>
                                    {!isLocked && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenEditInstallment(inst)}
                                          className="p-1 rounded text-slate-500 hover:text-[#142B35] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                                          title="Editar despesa da fatura"
                                        >
                                          <Edit2 className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRequestDeleteInstallment(inst)}
                                          className="p-1 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                          title="Excluir despesa da fatura"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}
          </div>
        </div>
      ) : tab === 'invoices' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {cards.flatMap((c) =>
            c.invoices.map((inv) => {
              const invAttachments = inv.attachments || [];
              return (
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
                  {inv.installments.length > 0 ? (
                    <div className="border-t border-slate-100 dark:border-slate-800 pt-2.5 space-y-1.5 max-h-60 overflow-y-auto">
                      {inv.installments.map((inst) => {
                        const isLocked = inst.status === 'paid' || inv.status === 'paid';
                        return (
                          <div
                            key={inst.id}
                            className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <span className="text-slate-600 dark:text-slate-300 truncate min-w-0 flex-1">
                              {formatDateBR(inst.purchaseDate)} · {inst.description}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono-tabular font-medium text-[#142B35] dark:text-white mr-1">
                                {formatBRL(inst.amountCents)}
                              </span>
                              {!isLocked && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditInstallment(inst)}
                                    className="p-1 rounded text-slate-500 hover:text-[#142B35] dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                                    title="Editar despesa da fatura"
                                  >
                                    <Edit2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRequestDeleteInstallment(inst)}
                                    className="p-1 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                                    title="Excluir despesa da fatura"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2">
                      Nenhuma despesa lançada nesta fatura.
                    </p>
                  )}
                  {invAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {invAttachments.map((att, idx) => (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => handleOpenPreview(invAttachments, idx)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] text-[#142B35] dark:text-slate-200 cursor-pointer"
                        >
                          <Paperclip className="w-3 h-3 text-[#B48E2E] dark:text-[#D6B45B]" />
                          <span className="max-w-44 truncate">{att.fileName}</span>
                          <span className="text-slate-400">({formatFileSize(att.sizeBytes)})</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        quickTargetRef.current = {
                          cardId: c.id,
                          invoiceId: inv.id,
                          category: 'invoice',
                        };
                        invoiceQuickInputRef.current?.click();
                      }}
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      Anexar fatura (máx. 10 MB)
                    </Button>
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
              );
            })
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
                  <th className="px-5 py-3 font-medium text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {allInstallments.map((inst) => {
                  const isLocked = inst.status === 'paid';
                  return (
                    <tr key={inst.id}>
                      <td className="px-5 py-3 text-xs font-medium text-[#142B35] dark:text-white">{inst.cardName}</td>
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">{inst.referenceMonth}</td>
                      <td className="px-5 py-3 font-medium">{inst.description}</td>
                      <td className="px-5 py-3 text-xs font-mono-tabular">
                        {inst.installmentNumber}/{inst.totalInstallments}
                      </td>
                      <td className="px-5 py-3 text-xs font-mono-tabular text-slate-500">{formatDateBR(inst.dueDate)}</td>
                      <td className="px-5 py-3 text-right font-mono-tabular font-semibold">{formatBRL(inst.amountCents)}</td>
                      <td className="px-5 py-3 text-right">
                        {!isLocked ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditInstallment(inst)}
                              className="p-1.5 rounded text-slate-500 hover:text-[#142B35] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="Editar parcela"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestDeleteInstallment(inst)}
                              className="p-1.5 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                              title="Excluir parcela"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-emerald-600 font-medium">Paga</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {allInstallments.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-400">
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

      {/* Edit Invoice Expense Modal */}
      <Modal
        open={editModalInst !== null}
        onClose={() => setEditModalInst(null)}
        title="Editar Despesa da Fatura"
      >
        {editModalInst && (
          <form onSubmit={handleSubmitEditInstallment} className="space-y-4">
            {countFollowingUnpaidInstallments(editModalInst) > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
                Parcela <strong>{editModalInst.installmentNumber}/{editModalInst.totalInstallments}</strong> · Existem{' '}
                <strong>{countFollowingUnpaidInstallments(editModalInst)}</strong> parcela(s) seguinte(s) em aberto. Ao salvar, você escolherá se a alteração vale somente para esta ou também para as restantes.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Descrição</label>
                <input
                  required
                  value={eDesc}
                  onChange={(e) => setEDesc(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Valor da parcela (R$)</label>
                <input
                  required
                  value={eAmount}
                  onChange={(e) => setEAmount(e.target.value)}
                  className={`${inputCls} font-mono-tabular`}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>Data da compra</label>
                <input
                  type="date"
                  required
                  value={eDate}
                  onChange={(e) => setEDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Categoria</label>
                <select
                  value={eCategoryId}
                  onChange={(e) => {
                    setECategoryId(e.target.value);
                    setESubcategoryId('');
                  }}
                  className={inputCls}
                >
                  <option value="">Sem categoria</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Subcategoria</label>
                <select
                  value={eSubcategoryId}
                  onChange={(e) => setESubcategoryId(e.target.value)}
                  disabled={!eCategoryId}
                  className={inputCls}
                >
                  <option value="">Opcional</option>
                  {(categories.find((c) => String(c.id) === eCategoryId)?.subcategories || []).map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Centro de custo</label>
                <select
                  value={eCostCenterId}
                  onChange={(e) => setECostCenterId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Opcional</option>
                  {costCenters.map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Observações</label>
                <input
                  value={eNotes}
                  onChange={(e) => setENotes(e.target.value)}
                  placeholder="Opcional"
                  className={inputCls}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditModalInst(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? 'Salvando...' : 'Salvar alterações'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Ask Scope Modal on Multi-Installment Edit */}
      <Modal
        open={editScopePrompt !== null}
        onClose={() => !savingEdit && setEditScopePrompt(null)}
        title="Alterar parcelas seguintes?"
      >
        {editScopePrompt && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Este lançamento (<strong className="text-[#142B35] dark:text-white">{editScopePrompt.installment.description}</strong>) possui mais{' '}
              <strong>{editScopePrompt.followingCount}</strong> parcela(s) seguinte(s) (da parcela{' '}
              {editScopePrompt.installment.installmentNumber}/{editScopePrompt.installment.totalInstallments} em diante). Deseja aplicar a alteração somente nesta parcela ou também nas parcelas restantes?
            </p>
            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={savingEdit}
                onClick={() => setEditScopePrompt(null)}
              >
                Voltar
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={savingEdit}
                onClick={() =>
                  void executeUpdateInstallment(editScopePrompt.installment.id, editScopePrompt.payload, 'single')
                }
              >
                Somente nesta parcela
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={savingEdit}
                onClick={() =>
                  void executeUpdateInstallment(editScopePrompt.installment.id, editScopePrompt.payload, 'following')
                }
              >
                Nesta e nas restantes ({editScopePrompt.followingCount + 1})
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Single Installment Delete Confirmation */}
      <ConfirmDialog
        open={deleteSingleInst !== null}
        onClose={() => !deletingInst && setDeleteSingleInst(null)}
        message={
          deleteSingleInst
            ? `Você realmente deseja excluir "${deleteSingleInst.description}" (${formatBRL(deleteSingleInst.amountCents)}) da fatura?`
            : 'Excluir despesa?'
        }
        onConfirm={() => {
          if (deleteSingleInst) {
            void executeDeleteInstallment(deleteSingleInst.id, 'single');
          }
        }}
      />

      {/* Multi-Installment Delete Scope Prompt */}
      <Modal
        open={deleteScopePrompt !== null}
        onClose={() => !deletingInst && setDeleteScopePrompt(null)}
        title="Excluir parcelas da fatura?"
      >
        {deleteScopePrompt && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              O lançamento <strong className="text-[#142B35] dark:text-white">{deleteScopePrompt.installment.description}</strong> possui mais{' '}
              <strong>{deleteScopePrompt.followingCount}</strong> parcela(s) seguinte(s). Deseja excluir somente esta parcela ou também as parcelas seguintes?
            </p>
            <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={deletingInst}
                onClick={() => setDeleteScopePrompt(null)}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={deletingInst}
                onClick={() => void executeDeleteInstallment(deleteScopePrompt.installment.id, 'single')}
              >
                Somente esta parcela
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={deletingInst}
                onClick={() => void executeDeleteInstallment(deleteScopePrompt.installment.id, 'following')}
              >
                Esta e as seguintes ({deleteScopePrompt.followingCount + 1})
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Shared hidden quick upload input for card/invoice attachment triggers */}
      <input
        ref={invoiceQuickInputRef}
        type="file"
        multiple
        accept=".pdf,.jpg,.jpeg,.png,.xml,.xls,.xlsx,.doc,.docx,.ofx,.txt,.zip"
        className="hidden"
        onChange={(e) => {
          const target = quickTargetRef.current;
          if (target) {
            void uploadCardAttachments(e.target.files, target.cardId, target.category, target.invoiceId);
          }
          e.target.value = '';
        }}
      />

      {/* 80% Screen Attachment Preview Modal */}
      <AttachmentPreviewModal
        open={previewOpen}
        items={previewItems}
        initialIndex={previewInitialIdx}
        onClose={() => setPreviewOpen(false)}
        onLoadItem={handleLoadAttachmentData}
      />
    </div>
  );
}
