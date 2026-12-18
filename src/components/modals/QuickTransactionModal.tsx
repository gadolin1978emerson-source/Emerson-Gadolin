import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Eye,
  Paperclip,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  apiFetch,
  centsToInputString,
  classifyLaunchDueStatus,
  localTodayISO,
  parseCurrencyToCents,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';
import { AttachmentPreviewModal, type PreviewAttachmentItem } from './AttachmentPreviewModal.tsx';

export type QuickActionKind = 'income' | 'expense' | 'transfer' | 'card_purchase';

interface AttachmentItem {
  id: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

interface FillRuleItem {
  id: number;
  name: string;
  transactionType: 'income' | 'expense' | 'both';
  matchMode: 'contains' | 'exact' | 'starts_with';
  matchText: string;
  matchContactId: number | null;
  fillDescription: string | null;
  amountCents: number | null;
  accountId: number | null;
  categoryId: number | null;
  subcategoryId: number | null;
  costCenterId: number | null;
  contactId: number | null;
  paymentMethodId: number | null;
  isSettled: boolean | null;
  recurrenceType: string | null;
  notes: string | null;
  isActive: boolean;
  usageCount: number;
}

interface FormSnapshot {
  description: string;
  amountStr: string;
  accountId: string;
  categoryId: string;
  subcategoryId: string;
  costCenterId: string;
  contactId: string;
  paymentMethodId: string;
  isSettled: boolean;
  recurrenceType: string;
  notes: string;
}

interface AppliedRuleBanner {
  rule: FillRuleItem;
  matchReason: string;
  filledLabels: string[];
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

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
  const { notifyToast, realtimeTick } = useAuth();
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
  const [fillRules, setFillRules] = useState<FillRuleItem[]>([]);
  const [listsReady, setListsReady] = useState(false);

  // Form fields
  const [description, setDescription] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [suggestedDocumentNumber, setSuggestedDocumentNumber] = useState('');
  const [documentNumberEdited, setDocumentNumberEdited] = useState(false);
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

  // Auto-fill matching tracking
  const manualFieldsRef = useRef<Set<string>>(new Set());
  const dismissedRuleIdsRef = useRef<Set<number>>(new Set());
  const preRuleSnapshotRef = useRef<FormSnapshot | null>(null);
  const lastRuleAutoDescRef = useRef<string | null>(null);
  const matchRequestSeqRef = useRef(0);
  const [appliedRule, setAppliedRule] = useState<AppliedRuleBanner | null>(null);

  // Rule creation state (positioned right below Observations)
  const [createFillRule, setCreateFillRule] = useState(false);
  const [ruleMatchMode, setRuleMatchMode] = useState<'contains' | 'exact' | 'starts_with'>('contains');
  const [ruleTransactionType, setRuleTransactionType] = useState<'expense' | 'income' | 'both'>('expense');
  const [ruleMatchText, setRuleMatchText] = useState('');
  const [ruleTextTouched, setRuleTextTouched] = useState(false);
  const [ruleTriggerByContact, setRuleTriggerByContact] = useState(false);
  const [ruleItems, setRuleItems] = useState({
    account: true,
    category: true,
    paymentMethod: true,
    contact: true,
    costCenter: true,
    amount: true,
    isSettled: true,
    recurrence: false,
    notes: false,
  });
  const [manageRulesOpen, setManageRulesOpen] = useState(false);

  // Attachments (positioned below fill rules & observations)
  const [pendingFiles, setPendingFiles] = useState<Array<{ fileName: string; mimeType: string; sizeBytes: number; fileDataBase64: string }>>([]);
  const [savedAttachments, setSavedAttachments] = useState<AttachmentItem[]>([]);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setListsReady(false);
      return;
    }

    const nextKind: QuickActionKind = editingTx
      ? editingTx.type === 'income'
        ? 'income'
        : 'expense'
      : initialKind;

    setKind(nextKind);
    manualFieldsRef.current = new Set();
    dismissedRuleIdsRef.current = new Set();
    preRuleSnapshotRef.current = null;
    lastRuleAutoDescRef.current = null;
    setAppliedRule(null);
    setCreateFillRule(false);
    setRuleMatchMode('contains');
    setRuleTransactionType(nextKind === 'income' ? 'income' : 'expense');
    setRuleMatchText('');
    setRuleTextTouched(false);
    setRuleTriggerByContact(false);
    setRuleItems({
      account: true,
      category: true,
      paymentMethod: true,
      contact: true,
      costCenter: true,
      amount: true,
      isSettled: true,
      recurrence: false,
      notes: false,
    });
    setListsReady(false);

    const currentToday = todayISO();

    void Promise.all([
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<Array<{ id: number; name: string }>>('/api/credit-cards'),
      apiFetch<Array<{ id: number; name: string; type: string; subcategories: Array<{ id: number; name: string }> }>>('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/cost-centers'),
      apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
      apiFetch<Array<{ id: number; name: string }>>('/api/payment-methods'),
      apiFetch<FillRuleItem[]>('/api/transaction-fill-rules').catch(() => [] as FillRuleItem[]),
      !editingTx
        ? apiFetch<{ documentNumber: string; sequence: number; dateBR: string; dateISO: string }>(
            `/api/transactions/next-document-number?date=${encodeURIComponent(currentToday)}`
          ).catch(() => null)
        : Promise.resolve(null),
    ]).then(([accs, crds, cats, ccs, conts, pms, rules, nextDocRes]) => {
      setAccounts(accs);
      setCards(crds);
      setCategories(sortCategoriesAlphabetical(cats));
      setCostCenters(ccs);
      setContacts(sortByNameAlphabetical(conts));
      setPaymentMethods(pms);
      setFillRules(rules);

      if (editingTx) {
        const existingDoc = String(editingTx.documentNumber || '');
        setDescription(String(editingTx.description || ''));
        setDocumentNumber(existingDoc);
        setSuggestedDocumentNumber(existingDoc);
        setDocumentNumberEdited(true);
        setAmountStr(centsToInputString(Number(editingTx.amountCents || 0)));
        setCompetenceDate(String(editingTx.competenceDate || currentToday));
        setDueDate(String(editingTx.dueDate || currentToday));
        setIsSettled(Boolean(editingTx.isSettled));
        setSettlementDate(String(editingTx.settlementDate || currentToday));
        setAccountId(editingTx.accountId ? String(editingTx.accountId) : accs[0] ? String(accs[0].id) : '');
        setCategoryId(editingTx.categoryId ? String(editingTx.categoryId) : '');
        setSubcategoryId(editingTx.subcategoryId ? String(editingTx.subcategoryId) : '');
        setCostCenterId(editingTx.costCenterId ? String(editingTx.costCenterId) : '');
        setContactId(editingTx.contactId ? String(editingTx.contactId) : '');
        setPaymentMethodId(editingTx.paymentMethodId ? String(editingTx.paymentMethodId) : '');
        setNotes(String(editingTx.notes || ''));
        setRuleMatchText(String(editingTx.description || ''));
        void apiFetch<AttachmentItem[]>(`/api/transactions/${editingTx.id}/attachments`).then(setSavedAttachments);
      } else {
        const nextDoc = nextDocRes?.documentNumber || '';
        setDescription('');
        setDocumentNumber(nextDoc);
        setSuggestedDocumentNumber(nextDoc);
        setDocumentNumberEdited(false);
        setAmountStr('');
        setCompetenceDate(currentToday);
        setDueDate(currentToday);
        setIsSettled(true);
        setSettlementDate(currentToday);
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
      setListsReady(true);
    });
  }, [open, initialKind, editingTx]);

  // Keep categories, subcategories, and contacts synced & sorted alphabetically on new launches or registry updates
  useEffect(() => {
    if (!open || realtimeTick === 0) return;
    void Promise.all([
      apiFetch<Array<{ id: number; name: string; type: string; subcategories: Array<{ id: number; name: string }> }>>('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/contacts'),
    ]).then(([cats, conts]) => {
      setCategories(sortCategoriesAlphabetical(cats));
      setContacts(sortByNameAlphabetical(conts));
    });
  }, [open, realtimeTick]);

  // Keep rule keyword & type synced while user hasn't manually overridden them
  useEffect(() => {
    if (!ruleTextTouched) {
      setRuleMatchText(description);
    }
  }, [description, ruleTextTouched]);

  useEffect(() => {
    if (kind === 'income' || kind === 'expense') {
      setRuleTransactionType(kind);
    }
  }, [kind]);

  // Automatic rule search & prefill when creating a new income or expense
  useEffect(() => {
    if (!open || !listsReady || editingTx) return;
    if (kind !== 'income' && kind !== 'expense') return;

    const trimmedDesc = description.trim();
    const numericContact = contactId ? Number(contactId) : null;
    if (trimmedDesc.length < 2 && !numericContact) {
      setAppliedRule(null);
      return;
    }

    const seq = ++matchRequestSeqRef.current;
    const timer = window.setTimeout(() => {
      void apiFetch<{
        match: { rule: FillRuleItem; score: number; matchReason: string } | null;
      }>('/api/transaction-fill-rules/match', {
        method: 'POST',
        body: JSON.stringify({
          type: kind,
          description: trimmedDesc,
          contactId: numericContact,
        }),
      })
        .then((res) => {
          if (seq !== matchRequestSeqRef.current) return;
          const match = res?.match;
          if (!match) return;
          const { rule, matchReason } = match;
          if (dismissedRuleIdsRef.current.has(rule.id)) return;
          if (appliedRule?.rule.id === rule.id) return;

          if (!preRuleSnapshotRef.current) {
            preRuleSnapshotRef.current = {
              description: trimmedDesc,
              amountStr,
              accountId,
              categoryId,
              subcategoryId,
              costCenterId,
              contactId,
              paymentMethodId,
              isSettled,
              recurrenceType,
              notes,
            };
          }

          const filledLabels: string[] = [];
          const manual = manualFieldsRef.current;

          const referenceDescription = (rule.fillDescription || rule.name || '').trim();
          if (
            referenceDescription &&
            !manual.has('description') &&
            referenceDescription !== trimmedDesc
          ) {
            lastRuleAutoDescRef.current = referenceDescription;
            setDescription(referenceDescription);
            filledLabels.push('Descrição');
          }

          if (rule.accountId && !manual.has('accountId') && accounts.some((a) => a.id === rule.accountId)) {
            setAccountId(String(rule.accountId));
            filledLabels.push('Conta');
          }

          if (rule.categoryId && !manual.has('categoryId')) {
            const matchedCat = categories.find((c) => c.id === rule.categoryId && c.type === kind);
            if (matchedCat) {
              setCategoryId(String(matchedCat.id));
              filledLabels.push('Categoria');
              if (
                rule.subcategoryId &&
                !manual.has('subcategoryId') &&
                matchedCat.subcategories.some((s) => s.id === rule.subcategoryId)
              ) {
                setSubcategoryId(String(rule.subcategoryId));
                filledLabels.push('Subcategoria');
              } else if (!manual.has('subcategoryId')) {
                setSubcategoryId('');
              }
            }
          }

          if (
            rule.paymentMethodId &&
            !manual.has('paymentMethodId') &&
            paymentMethods.some((p) => p.id === rule.paymentMethodId)
          ) {
            setPaymentMethodId(String(rule.paymentMethodId));
            filledLabels.push('Pagamento');
          }

          if (
            rule.costCenterId &&
            !manual.has('costCenterId') &&
            costCenters.some((cc) => cc.id === rule.costCenterId)
          ) {
            setCostCenterId(String(rule.costCenterId));
            filledLabels.push('Centro de custo');
          }

          if (
            rule.contactId &&
            !manual.has('contactId') &&
            contacts.some((ct) => ct.id === rule.contactId)
          ) {
            setContactId(String(rule.contactId));
            filledLabels.push('Contato');
          }

          if (rule.amountCents && rule.amountCents > 0 && !manual.has('amountStr') && !amountStr.trim()) {
            setAmountStr(centsToInputString(rule.amountCents));
            filledLabels.push('Valor');
          }

          if (typeof rule.isSettled === 'boolean' && !manual.has('isSettled')) {
            setIsSettled(rule.isSettled);
            filledLabels.push(rule.isSettled ? 'Liquidado' : 'Pendente');
          }

          if (rule.recurrenceType && rule.recurrenceType !== 'none' && !manual.has('recurrenceType')) {
            setRecurrenceType(rule.recurrenceType);
            filledLabels.push('Recorrência');
          }

          if (rule.notes && !manual.has('notes') && !notes.trim()) {
            setNotes(rule.notes);
            filledLabels.push('Observações');
          }

          if (filledLabels.length > 0) {
            setAppliedRule({ rule, matchReason, filledLabels });
          }
        })
        .catch(() => {});
    }, 200);

    return () => window.clearTimeout(timer);
  }, [
    open,
    listsReady,
    editingTx,
    kind,
    description,
    contactId,
    accounts,
    categories,
    paymentMethods,
    costCenters,
    contacts,
    appliedRule?.rule.id,
  ]);

  const handleUndoAppliedRule = () => {
    if (!appliedRule) return;
    dismissedRuleIdsRef.current.add(appliedRule.rule.id);
    const snap = preRuleSnapshotRef.current;
    if (snap) {
      if (!manualFieldsRef.current.has('description')) setDescription(snap.description);
      if (!manualFieldsRef.current.has('amountStr')) setAmountStr(snap.amountStr);
      if (!manualFieldsRef.current.has('accountId')) setAccountId(snap.accountId);
      if (!manualFieldsRef.current.has('categoryId')) setCategoryId(snap.categoryId);
      if (!manualFieldsRef.current.has('subcategoryId')) setSubcategoryId(snap.subcategoryId);
      if (!manualFieldsRef.current.has('costCenterId')) setCostCenterId(snap.costCenterId);
      if (!manualFieldsRef.current.has('contactId')) setContactId(snap.contactId);
      if (!manualFieldsRef.current.has('paymentMethodId')) setPaymentMethodId(snap.paymentMethodId);
      if (!manualFieldsRef.current.has('isSettled')) setIsSettled(snap.isSettled);
      if (!manualFieldsRef.current.has('recurrenceType')) setRecurrenceType(snap.recurrenceType);
      if (!manualFieldsRef.current.has('notes')) setNotes(snap.notes);
    }
    lastRuleAutoDescRef.current = null;
    preRuleSnapshotRef.current = null;
    setAppliedRule(null);
  };

  const filteredCats = categories.filter((c) => (kind === 'income' ? c.type === 'income' : c.type === 'expense'));
  const selectedCat = filteredCats.find((c) => String(c.id) === categoryId);
  const selectedAccount = accounts.find((a) => String(a.id) === accountId);
  const selectedSubcat = selectedCat?.subcategories.find((s) => String(s.id) === subcategoryId);
  const selectedPaymentMethod = paymentMethods.find((p) => String(p.id) === paymentMethodId);
  const selectedCostCenter = costCenters.find((c) => String(c.id) === costCenterId);
  const selectedContact = contacts.find((c) => String(c.id) === contactId);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const totalCount = pendingFiles.length + savedAttachments.length + files.length;
    if (totalCount > 10) {
      notifyToast('Limite de anexos', 'Máximo de 10 arquivos por lançamento.', 'warning');
      return;
    }

    for (const file of files) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        notifyToast('Arquivo muito grande', `${file.name} excede o limite de 10 MB.`, 'error');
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

  const previewItems: PreviewAttachmentItem[] = [
    ...savedAttachments.map((att) => ({
      key: `saved_${att.id}`,
      id: att.id,
      name: att.fileName,
      mime: att.mimeType,
      sizeBytes: att.sizeBytes,
    })),
    ...pendingFiles.map((pf, idx) => ({
      key: `pending_${idx}_${pf.fileName}`,
      name: pf.fileName,
      mime: pf.mimeType,
      sizeBytes: pf.sizeBytes,
      dataUrl: `data:${pf.mimeType};base64,${pf.fileDataBase64}`,
    })),
  ];

  const handleLoadPreviewItem = async (item: PreviewAttachmentItem) => {
    if (!item.id) {
      return { dataUrl: item.dataUrl || '', mime: item.mime, name: item.name };
    }
    const data = await apiFetch<{ fileName: string; mimeType: string; fileDataBase64: string }>(
      `/api/attachments/${item.id}/download`
    );
    return {
      name: data.fileName,
      mime: data.mimeType,
      dataUrl: `data:${data.mimeType};base64,${data.fileDataBase64}`,
    };
  };

  const saveRuleIfRequested = async (amountCents: number) => {
    if (!createFillRule || (kind !== 'income' && kind !== 'expense')) return false;
    const matchText = ruleMatchText.trim() || description.trim();
    if (matchText.length < 2 && !(ruleTriggerByContact && contactId)) {
      notifyToast(
        'Regra não salva',
        'Informe uma palavra-chave com ao menos 2 caracteres para a regra.',
        'warning'
      );
      return false;
    }

    await apiFetch('/api/transaction-fill-rules', {
      method: 'POST',
      body: JSON.stringify({
        name: matchText || selectedContact?.name || 'Regra automática',
        transactionType: ruleTransactionType,
        matchMode: ruleMatchMode,
        matchText,
        matchContactId: ruleTriggerByContact && contactId ? Number(contactId) : null,
        fillDescription: description.trim() || null,
        amountCents: ruleItems.amount && amountCents > 0 ? amountCents : null,
        accountId: ruleItems.account && accountId ? Number(accountId) : null,
        categoryId: ruleItems.category && categoryId ? Number(categoryId) : null,
        subcategoryId: ruleItems.category && subcategoryId ? Number(subcategoryId) : null,
        paymentMethodId: ruleItems.paymentMethod && paymentMethodId ? Number(paymentMethodId) : null,
        costCenterId: ruleItems.costCenter && costCenterId ? Number(costCenterId) : null,
        contactId: ruleItems.contact && contactId ? Number(contactId) : null,
        isSettled: ruleItems.isSettled ? isSettled : null,
        recurrenceType: ruleItems.recurrence && !editingTx ? recurrenceType : null,
        notes: ruleItems.notes && notes.trim() ? notes.trim() : null,
      }),
    });
    return true;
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
            documentNumber: documentNumber.trim() || null,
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
        const ruleSaved = await saveRuleIfRequested(amountCents);
        notifyToast(
          'Lançamento atualizado',
          ruleSaved ? `${description} · Regra de preenchimento criada.` : description,
          'success'
        );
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
            documentNumber: documentNumber.trim() || null,
            autoDocumentNumber: !documentNumberEdited,
            documentDate: todayISO(),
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
            appliedFillRuleId: appliedRule?.rule.id ?? null,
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

        const ruleSaved = await saveRuleIfRequested(amountCents);
        notifyToast(
          kind === 'income' ? 'Receita registrada' : 'Despesa registrada',
          ruleSaved ? `${description} · Regra automática criada.` : description,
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

  const handleToggleRuleActive = async (rule: FillRuleItem) => {
    const updated = await apiFetch<FillRuleItem>(`/api/transaction-fill-rules/${rule.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !rule.isActive }),
    });
    setFillRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
  };

  const handleDeleteRule = async (ruleId: number) => {
    await apiFetch(`/api/transaction-fill-rules/${ruleId}`, { method: 'DELETE' });
    setFillRules((prev) => prev.filter((r) => r.id !== ruleId));
    if (appliedRule?.rule.id === ruleId) setAppliedRule(null);
    notifyToast('Regra removida', 'A regra de preenchimento foi excluída.', 'success');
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
                  onClick={() => {
                    setKind(t.id as QuickActionKind);
                    setAppliedRule(null);
                    manualFieldsRef.current = new Set();
                    dismissedRuleIdsRef.current = new Set();
                    preRuleSnapshotRef.current = null;
                    lastRuleAutoDescRef.current = null;
                  }}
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
                onChange={(e) => {
                  const val = e.target.value;
                  setDescription(val);
                  if (!val.trim()) {
                    manualFieldsRef.current.delete('description');
                    lastRuleAutoDescRef.current = null;
                    preRuleSnapshotRef.current = null;
                    setAppliedRule(null);
                  } else if (appliedRule && lastRuleAutoDescRef.current && val !== lastRuleAutoDescRef.current) {
                    manualFieldsRef.current.add('description');
                  }
                }}
                placeholder={
                  kind === 'transfer'
                    ? 'Ex: Transferência para reserva'
                    : 'Digite palavras-chave (ex: Supermercado, Energia, Salário)...'
                }
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Valor (R$)</label>
              <input
                required
                value={amountStr}
                onChange={(e) => {
                  const val = e.target.value;
                  setAmountStr(val);
                  if (val.trim()) {
                    manualFieldsRef.current.add('amountStr');
                  } else {
                    manualFieldsRef.current.delete('amountStr');
                  }
                }}
                placeholder="0,00"
                className={`${inputCls} font-mono-tabular`}
              />
            </div>
          </div>

          {/* Automatic Rule Applied Notification Banner */}
          {appliedRule && !editingTx && (kind === 'income' || kind === 'expense') && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-[#142B35]/5 dark:bg-[#D6B45B]/10 border border-[#D6B45B]/45 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Wand2 className="w-3.5 h-3.5 text-[#B48E2E] dark:text-[#D6B45B] shrink-0" />
                <span className="text-[#142B35] dark:text-slate-100 truncate">
                  Regra aplicada: <strong>{appliedRule.rule.name}</strong> ({appliedRule.filledLabels.join(', ')})
                </span>
              </div>
              <button
                type="button"
                onClick={handleUndoAppliedRule}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-[#142B35] dark:hover:text-white cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                Desfazer
              </button>
            </div>
          )}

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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className={labelCls}>Número do documento</label>
                    {!editingTx && documentNumberEdited && suggestedDocumentNumber && (
                      <button
                        type="button"
                        onClick={() => {
                          setDocumentNumber(suggestedDocumentNumber);
                          setDocumentNumberEdited(false);
                        }}
                        className="text-[11px] font-medium text-[#B48E2E] dark:text-[#D6B45B] hover:underline mb-1 cursor-pointer"
                      >
                        Usar automático ({suggestedDocumentNumber})
                      </button>
                    )}
                  </div>
                  <input
                    value={documentNumber}
                    onChange={(e) => {
                      setDocumentNumber(e.target.value);
                      setDocumentNumberEdited(true);
                    }}
                    placeholder={suggestedDocumentNumber || '001.07/12/2026'}
                    className={`${inputCls} font-mono-tabular`}
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 pb-2">
                  {editingTx
                    ? 'Referência sequencial do documento (formato NNN.DD/MM/AAAA).'
                    : 'Sequência diária automática (ex: 001, 002, 003) + data atual.'}
                </p>
              </div>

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
                        onChange={(e) => {
                          manualFieldsRef.current.add('isSettled');
                          setIsSettled(e.target.checked);
                        }}
                        className="rounded border-slate-300"
                      />
                      Liquidado
                    </label>
                    {isSettled ? (
                      <input
                        type="date"
                        value={settlementDate}
                        onChange={(e) => setSettlementDate(e.target.value)}
                        className={inputCls}
                      />
                    ) : (
                      (() => {
                        const previewStatus = classifyLaunchDueStatus({
                          isSettled: false,
                          dueDate,
                          today: localTodayISO(),
                        });
                        const previewTone =
                          previewStatus.code === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : previewStatus.code === 'due_today'
                            ? 'text-amber-700 dark:text-amber-300 font-semibold'
                            : previewStatus.code === 'due_soon'
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-sky-700 dark:text-sky-400 font-medium';
                        return <span className={`text-xs ${previewTone}`}>{previewStatus.label}</span>;
                      })()
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Conta bancária</label>
                  <select
                    required
                    value={accountId}
                    onChange={(e) => {
                      manualFieldsRef.current.add('accountId');
                      setAccountId(e.target.value);
                    }}
                    className={inputCls}
                  >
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
                      manualFieldsRef.current.add('categoryId');
                      manualFieldsRef.current.delete('subcategoryId');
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
                  <select
                    value={subcategoryId}
                    onChange={(e) => {
                      manualFieldsRef.current.add('subcategoryId');
                      setSubcategoryId(e.target.value);
                    }}
                    className={inputCls}
                  >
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
                  <select
                    value={paymentMethodId}
                    onChange={(e) => {
                      manualFieldsRef.current.add('paymentMethodId');
                      setPaymentMethodId(e.target.value);
                    }}
                    className={inputCls}
                  >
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
                  <select
                    value={costCenterId}
                    onChange={(e) => {
                      manualFieldsRef.current.add('costCenterId');
                      setCostCenterId(e.target.value);
                    }}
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
                  <label className={labelCls}>Contato</label>
                  <select
                    value={contactId}
                    onChange={(e) => {
                      manualFieldsRef.current.add('contactId');
                      setContactId(e.target.value);
                    }}
                    className={inputCls}
                  >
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
                    <select
                      value={recurrenceType}
                      onChange={(e) => {
                        manualFieldsRef.current.add('recurrenceType');
                        setRecurrenceType(e.target.value);
                      }}
                      className={inputCls}
                    >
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
              onChange={(e) => {
                const val = e.target.value;
                setNotes(val);
                if (val.trim()) {
                  manualFieldsRef.current.add('notes');
                } else {
                  manualFieldsRef.current.delete('notes');
                }
              }}
              placeholder="Detalhes adicionais deste lançamento..."
              className={inputCls}
            />
          </div>

          {/* Auto-fill Rule Creation positioned right below Observations */}
          {(kind === 'income' || kind === 'expense') && (
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wand2 className="w-4 h-4 text-[#B48E2E] dark:text-[#D6B45B] shrink-0" />
                  <div>
                    <p className="text-xs font-semibold text-[#142B35] dark:text-white">
                      Regra de preenchimento automático
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Preencha lançamentos futuros iguais ou semelhantes automaticamente
                    </p>
                  </div>
                </div>
                {fillRules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setManageRulesOpen(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    Regras salvas ({fillRules.length})
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Criar regra de preenchimento para este lançamento?
                </span>
                <div className="inline-flex p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCreateFillRule(false)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      !createFillRule
                        ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Não criar regra
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateFillRule(true)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1 ${
                      createFillRule
                        ? 'bg-[#142B35] text-white dark:bg-[#D6B45B] dark:text-[#142B35] shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {createFillRule && <Check className="w-3 h-3" />}
                    Sim, criar regra
                  </button>
                </div>
              </div>

              {createFillRule && (
                <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>Critério de busca</label>
                      <select
                        value={ruleMatchMode}
                        onChange={(e) => setRuleMatchMode(e.target.value as typeof ruleMatchMode)}
                        className={inputCls}
                      >
                        <option value="contains">Semelhante (contém / parecido)</option>
                        <option value="exact">Igual (descrição exata)</option>
                        <option value="starts_with">Começa com o termo</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Aplicar em</label>
                      <select
                        value={ruleTransactionType}
                        onChange={(e) => setRuleTransactionType(e.target.value as typeof ruleTransactionType)}
                        className={inputCls}
                      >
                        <option value="expense">Apenas Despesas</option>
                        <option value="income">Apenas Receitas</option>
                        <option value="both">Receitas e Despesas</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Termo / palavra-chave</label>
                      <input
                        value={ruleMatchText}
                        onChange={(e) => {
                          setRuleTextTouched(true);
                          setRuleMatchText(e.target.value);
                        }}
                        placeholder="Ex: Supermercado, Uber..."
                        className={inputCls}
                      />
                    </div>
                  </div>

                  {contactId && selectedContact && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ruleTriggerByContact}
                        onChange={(e) => setRuleTriggerByContact(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Também acionar automaticamente ao selecionar o contato <strong>{selectedContact.name}</strong>
                    </label>
                  )}

                  <div>
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-2">
                      Itens que serão preenchidos automaticamente nos próximos lançamentos:
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.account}
                          onChange={(e) => setRuleItems((p) => ({ ...p, account: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Conta{selectedAccount ? `: ${selectedAccount.name}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.category}
                          onChange={(e) => setRuleItems((p) => ({ ...p, category: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Categoria{selectedCat ? `: ${selectedCat.name}` : ''}
                          {selectedSubcat ? ` / ${selectedSubcat.name}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.paymentMethod}
                          onChange={(e) => setRuleItems((p) => ({ ...p, paymentMethod: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Pagamento{selectedPaymentMethod ? `: ${selectedPaymentMethod.name}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.contact}
                          onChange={(e) => setRuleItems((p) => ({ ...p, contact: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Contato{selectedContact ? `: ${selectedContact.name}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.costCenter}
                          onChange={(e) => setRuleItems((p) => ({ ...p, costCenter: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Centro de custo{selectedCostCenter ? `: ${selectedCostCenter.name}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.amount}
                          onChange={(e) => setRuleItems((p) => ({ ...p, amount: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Valor{amountStr.trim() ? `: R$ ${amountStr}` : ''}
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.isSettled}
                          onChange={(e) => setRuleItems((p) => ({ ...p, isSettled: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">
                          Situação:{' '}
                          {classifyLaunchDueStatus({
                            isSettled,
                            dueDate,
                            today: localTodayISO(),
                          }).label}
                        </span>
                      </label>

                      {!editingTx && (
                        <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={ruleItems.recurrence}
                            onChange={(e) => setRuleItems((p) => ({ ...p, recurrence: e.target.checked }))}
                            className="rounded border-slate-300"
                          />
                          <span className="truncate">Recorrência</span>
                        </label>
                      )}

                      <label className="flex items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ruleItems.notes}
                          onChange={(e) => setRuleItems((p) => ({ ...p, notes: e.target.checked }))}
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">Observações</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Financial Attachments positioned below Observations */}
          {(kind === 'income' || kind === 'expense') && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" />
                  Anexos financeiros ({savedAttachments.length + pendingFiles.length}/10 · máx. 10 MB)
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
                  {savedAttachments.map((att, idx) => (
                    <div
                      key={att.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewIndex(idx)}
                        className="truncate font-medium text-slate-700 dark:text-slate-200 hover:text-[#142B35] dark:hover:text-white text-left cursor-pointer"
                        title="Abrir pré-visualização em 80% da tela"
                      >
                        {att.fileName} · {(att.sizeBytes / 1024).toFixed(0)} KB
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewIndex(idx)}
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
                  {pendingFiles.map((pf, idx) => {
                    const previewIdx = savedAttachments.length + idx;
                    return (
                      <div
                        key={`${pf.fileName}_${idx}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewIndex(previewIdx)}
                          className="truncate text-slate-700 dark:text-slate-200 hover:text-[#142B35] dark:hover:text-white text-left cursor-pointer"
                          title="Abrir pré-visualização em 80% da tela"
                        >
                          {pf.fileName} · {(pf.sizeBytes / 1024).toFixed(0)} KB
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPreviewIndex(previewIdx)}
                            className="p-1 text-slate-500 hover:text-[#142B35] dark:hover:text-white cursor-pointer"
                            title="Pré-visualizar"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-red-500 cursor-pointer"
                            title="Remover anexo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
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

      {/* Manage Saved Fill Rules Modal */}
      <Modal
        open={manageRulesOpen}
        onClose={() => setManageRulesOpen(false)}
        title="Regras de Preenchimento Automático"
        subtitle="Gerencie as regras utilizadas ao criar novas receitas e despesas"
        maxWidth="max-w-lg"
      >
        <div className="space-y-2.5">
          {fillRules.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              Nenhuma regra cadastrada ainda.
            </p>
          ) : (
            fillRules.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold text-[#142B35] dark:text-white truncate">
                      {rule.name}
                    </p>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {rule.transactionType === 'income'
                        ? 'Receita'
                        : rule.transactionType === 'expense'
                        ? 'Despesa'
                        : 'Ambos'}
                      {' · '}
                      {rule.matchMode === 'exact'
                        ? 'Igual'
                        : rule.matchMode === 'starts_with'
                        ? 'Começa com'
                        : 'Semelhante'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    Busca: &ldquo;{rule.matchText || 'Contato vinculado'}&rdquo; · Usada {rule.usageCount}x
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleRuleActive(rule)}
                    className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                      rule.isActive
                        ? 'border-emerald-300 text-emerald-700 bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:bg-emerald-950/40'
                        : 'border-slate-300 text-slate-500 bg-white dark:border-slate-700 dark:bg-slate-800'
                    }`}
                  >
                    {rule.isActive ? 'Ativa' : 'Pausada'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteRule(rule.id)}
                    className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                    title="Excluir regra"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
          <div className="flex justify-end pt-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setManageRulesOpen(false)}>
              <X className="w-3.5 h-3.5" />
              Fechar
            </Button>
          </div>
        </div>
      </Modal>

      <AttachmentPreviewModal
        open={previewIndex !== null}
        items={previewItems}
        initialIndex={previewIndex ?? 0}
        onLoadItem={handleLoadPreviewItem}
        onClose={() => setPreviewIndex(null)}
      />
    </>
  );
}
