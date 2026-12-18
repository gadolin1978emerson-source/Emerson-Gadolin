export function centsToBRL(cents: number): string {
  const value = cents / 100;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function parseBRLToCents(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return 0;
    return Math.round(input * 100);
  }
  const trimmed = input.trim();
  if (!trimmed) return 0;
  // Handle Brazilian format (1.234,56) or standard decimal (1234.56)
  const hasComma = trimmed.includes(',');
  const normalized = hasComma
    ? trimmed.replace(/[^\d,-]/g, '').replace(',', '.')
    : trimmed.replace(/[^\d.-]/g, '');
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function validateCPF(rawCpf: string): boolean {
  const cpf = rawCpf.replace(/\D/g, '');
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(cpf.charAt(i)) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  if (remainder !== Number(cpf.charAt(9))) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(cpf.charAt(i)) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  return remainder === Number(cpf.charAt(10));
}

export function validateCNPJ(rawCnpj: string): boolean {
  const cnpj = rawCnpj.replace(/\D/g, '');
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const calcDigit = (base: string, weights: number[]) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      sum += Number(base.charAt(i)) * weights[i];
    }
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const d1 = calcDigit(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(cnpj.charAt(12))) return false;
  const d2 = calcDigit(cnpj.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(cnpj.charAt(13));
}

export function addMonthsToYYYYMM(yyyyMm: string, offset: number): string {
  const [yStr, mStr] = yyyyMm.split('-');
  const year = Number(yStr);
  const month = Number(mStr) - 1;
  const date = new Date(Date.UTC(year, month + offset, 1));
  const newYear = date.getUTCFullYear();
  const newMonth = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${newYear}-${newMonth}`;
}

export function clampDayInMonth(year: number, month1Based: number, day: number): string {
  const lastDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  const clamped = Math.min(Math.max(1, day), lastDay);
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

export function computeInvoiceMonth(purchaseDateStr: string, closingDay: number): string {
  const [yStr, mStr, dStr] = purchaseDateStr.split('-');
  const day = Number(dStr);
  const baseMonth = `${yStr}-${mStr}`;
  // Purchases on or after closingDay belong to the next invoice month
  if (day >= closingDay) {
    return addMonthsToYYYYMM(baseMonth, 1);
  }
  return baseMonth;
}

export function computeInvoiceDates(referenceMonth: string, closingDay: number, dueDay: number) {
  const [yStr, mStr] = referenceMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const closingDate = clampDayInMonth(year, month, closingDay);

  let dueMonth = referenceMonth;
  if (dueDay <= closingDay) {
    dueMonth = addMonthsToYYYYMM(referenceMonth, 1);
  }
  const [dyStr, dmStr] = dueMonth.split('-');
  const dueDate = clampDayInMonth(Number(dyStr), Number(dmStr), dueDay);

  return { closingDate, dueDate };
}

export function splitInstallments(totalCents: number, count: number): number[] {
  const safeCount = Math.max(1, Math.floor(count));
  const base = Math.floor(totalCents / safeCount);
  const remainder = totalCents - base * safeCount;
  const parts: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    parts.push(i === 0 ? base + remainder : base);
  }
  return parts;
}

export interface LedgerEntry {
  type: string;
  amountCents: number;
  isSettled: boolean;
}

export function computeAccountBalances(initialBalanceCents: number, entries: LedgerEntry[]) {
  let currentBalanceCents = initialBalanceCents;
  let projectedBalanceCents = initialBalanceCents;

  for (const tx of entries) {
    const isPositive = tx.type === 'income' || tx.type === 'transfer_in';
    const delta = isPositive ? tx.amountCents : -tx.amountCents;
    projectedBalanceCents += delta;
    if (tx.isSettled) {
      currentBalanceCents += delta;
    }
  }

  return { currentBalanceCents, projectedBalanceCents };
}

export function computePeriodTotals(
  entries: Array<{ type: string; amountCents: number; isSettled: boolean }>
) {
  let incomeSettledCents = 0;
  let incomeProjectedCents = 0;
  let expenseSettledCents = 0;
  let expenseProjectedCents = 0;

  for (const tx of entries) {
    // Transfers NEVER count as income or expense
    if (tx.type === 'transfer_in' || tx.type === 'transfer_out') continue;

    if (tx.type === 'income') {
      incomeProjectedCents += tx.amountCents;
      if (tx.isSettled) incomeSettledCents += tx.amountCents;
    } else if (tx.type === 'expense' || tx.type === 'invoice_payment') {
      expenseProjectedCents += tx.amountCents;
      if (tx.isSettled) expenseSettledCents += tx.amountCents;
    }
  }

  return {
    incomeSettledCents,
    incomeProjectedCents,
    expenseSettledCents,
    expenseProjectedCents,
    netSettledCents: incomeSettledCents - expenseSettledCents,
    netProjectedCents: incomeProjectedCents - expenseProjectedCents,
  };
}

export function computePercentageDelta(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

export function evaluateBudgetStatus(limitCents: number, spentCents: number, thresholds: number[]) {
  const safeLimit = Math.max(1, limitCents);
  const percentUsed = Number(((spentCents / safeLimit) * 100).toFixed(1));
  const remainingCents = limitCents - spentCents;
  const sortedThresholds = Array.from(
    new Set(thresholds.map(Number).filter((t) => Number.isFinite(t) && t > 0 && t <= 200))
  ).sort((a, b) => a - b);
  const alertsEnabled = sortedThresholds.length > 0;
  const sub100 = sortedThresholds.filter((t) => t < 100);
  const warningThreshold = sub100.length > 0 ? (sub100.includes(80) ? 80 : sub100[sub100.length - 1]) : null;
  const crossedThresholds = sortedThresholds.filter((t) => percentUsed >= t);
  const highestCrossed = crossedThresholds.length > 0 ? crossedThresholds[crossedThresholds.length - 1] : null;
  const isExceeded = percentUsed >= 100;
  const isWarning = alertsEnabled && warningThreshold !== null && percentUsed >= warningThreshold && !isExceeded;
  const alertLevel: 'ok' | 'attention' | 'warning' | 'exceeded' =
    alertsEnabled && isExceeded
      ? 'exceeded'
      : isWarning
      ? 'warning'
      : alertsEnabled && highestCrossed !== null
      ? 'attention'
      : 'ok';

  return {
    percentUsed,
    remainingCents,
    alertsEnabled,
    warningThreshold,
    isWarning,
    isExceeded,
    alertLevel,
    crossedThresholds,
    highestCrossed,
  };
}

export interface OpenSummaryInput {
  payables: Array<{ amountCents: number; paidAmountCents: number; status: string; dueDate: string }>;
  receivables: Array<{ amountCents: number; receivedAmountCents: number; status: string; expectedDate: string }>;
  pendingTransactions: Array<{ type: string; amountCents: number; isSettled: boolean; dueDate: string }>;
  invoices: Array<{ totalCents: number; paidCents: number; status: string; dueDate: string }>;
  periodStart: string;
  periodEnd: string;
  currentMonth?: string; // YYYY-MM
}

export function computeOpenPayablesAndReceivablesSummary(input: OpenSummaryInput) {
  const currentMonth = input.currentMonth || input.periodStart.slice(0, 7);

  let billPayablesCents = 0;
  let billPayablesPeriodCents = 0;
  let billPayablesCurrentMonthCents = 0;
  let payablesCount = 0;
  let currentMonthPayablesCount = 0;

  for (const p of input.payables) {
    if (p.status === 'paid' || p.status === 'cancelled') continue;
    const rem = Math.max(0, p.amountCents - p.paidAmountCents);
    if (rem <= 0) continue;
    billPayablesCents += rem;
    payablesCount++;
    if (p.dueDate >= input.periodStart && p.dueDate <= input.periodEnd) {
      billPayablesPeriodCents += rem;
    }
    if (p.dueDate.startsWith(currentMonth)) {
      billPayablesCurrentMonthCents += rem;
      currentMonthPayablesCount++;
    }
  }

  let pendingTxPayablesCents = 0;
  let pendingTxPayablesPeriodCents = 0;
  let pendingTxPayablesCurrentMonthCents = 0;
  let pendingTxReceivablesCents = 0;
  let pendingTxReceivablesPeriodCents = 0;
  let pendingTxReceivablesCurrentMonthCents = 0;
  let receivablesCount = 0;
  let currentMonthReceivablesCount = 0;

  for (const tx of input.pendingTransactions) {
    if (tx.isSettled) continue;
    if (tx.amountCents <= 0) continue;
    if (tx.type === 'expense' || tx.type === 'invoice_payment') {
      pendingTxPayablesCents += tx.amountCents;
      payablesCount++;
      if (tx.dueDate >= input.periodStart && tx.dueDate <= input.periodEnd) {
        pendingTxPayablesPeriodCents += tx.amountCents;
      }
      if (tx.dueDate.startsWith(currentMonth)) {
        pendingTxPayablesCurrentMonthCents += tx.amountCents;
        currentMonthPayablesCount++;
      }
    } else if (tx.type === 'income') {
      pendingTxReceivablesCents += tx.amountCents;
      receivablesCount++;
      if (tx.dueDate >= input.periodStart && tx.dueDate <= input.periodEnd) {
        pendingTxReceivablesPeriodCents += tx.amountCents;
      }
      if (tx.dueDate.startsWith(currentMonth)) {
        pendingTxReceivablesCurrentMonthCents += tx.amountCents;
        currentMonthReceivablesCount++;
      }
    }
  }

  let unpaidInvoicesCents = 0;
  let unpaidInvoicesPeriodCents = 0;
  let unpaidInvoicesCurrentMonthCents = 0;
  for (const inv of input.invoices) {
    if (inv.status === 'paid') continue;
    const rem = Math.max(0, inv.totalCents - inv.paidCents);
    if (rem <= 0) continue;
    unpaidInvoicesCents += rem;
    payablesCount++;
    if (inv.dueDate >= input.periodStart && inv.dueDate <= input.periodEnd) {
      unpaidInvoicesPeriodCents += rem;
    }
    if (inv.dueDate.startsWith(currentMonth)) {
      unpaidInvoicesCurrentMonthCents += rem;
      currentMonthPayablesCount++;
    }
  }

  let billReceivablesCents = 0;
  let billReceivablesPeriodCents = 0;
  let billReceivablesCurrentMonthCents = 0;
  for (const r of input.receivables) {
    if (r.status === 'received' || r.status === 'cancelled') continue;
    const rem = Math.max(0, r.amountCents - r.receivedAmountCents);
    if (rem <= 0) continue;
    billReceivablesCents += rem;
    receivablesCount++;
    if (r.expectedDate >= input.periodStart && r.expectedDate <= input.periodEnd) {
      billReceivablesPeriodCents += rem;
    }
    if (r.expectedDate.startsWith(currentMonth)) {
      billReceivablesCurrentMonthCents += rem;
      currentMonthReceivablesCount++;
    }
  }

  return {
    accountsPayableCents: billPayablesCents + pendingTxPayablesCents + unpaidInvoicesCents,
    accountsPayablePeriodCents: billPayablesPeriodCents + pendingTxPayablesPeriodCents + unpaidInvoicesPeriodCents,
    accountsPayableCount: payablesCount,
    currentMonthPayablesCents:
      billPayablesCurrentMonthCents + pendingTxPayablesCurrentMonthCents + unpaidInvoicesCurrentMonthCents,
    currentMonthPayablesCount,
    currentMonthPayablesBreakdown: {
      billsCents: billPayablesCurrentMonthCents,
      pendingTxCents: pendingTxPayablesCurrentMonthCents,
      invoicesCents: unpaidInvoicesCurrentMonthCents,
    },
    accountsReceivableCents: billReceivablesCents + pendingTxReceivablesCents,
    accountsReceivablePeriodCents: billReceivablesPeriodCents + pendingTxReceivablesPeriodCents,
    accountsReceivableCount: receivablesCount,
    currentMonthReceivablesCents: billReceivablesCurrentMonthCents + pendingTxReceivablesCurrentMonthCents,
    currentMonthReceivablesCount,
    currentMonthReceivablesBreakdown: {
      billsCents: billReceivablesCurrentMonthCents,
      pendingTxCents: pendingTxReceivablesCurrentMonthCents,
    },
    projectedExtraDeltaCents: billReceivablesCents - billPayablesCents - unpaidInvoicesCents,
    payablesBreakdown: {
      billsCents: billPayablesCents,
      pendingTxCents: pendingTxPayablesCents,
      invoicesCents: unpaidInvoicesCents,
    },
    receivablesBreakdown: {
      billsCents: billReceivablesCents,
      pendingTxCents: pendingTxReceivablesCents,
    },
  };
}

export interface UnifiedPayableItem {
  id: number;
  rowKey: string;
  source: 'payable' | 'transaction' | 'invoice';
  description: string;
  dueDate: string;
  amountCents: number;
  paidAmountCents: number;
  remainingCents: number;
  status: string;
  accountId: number | null;
  categoryId: number | null;
  supplierId: number | null;
}

export function buildUnifiedPayablesOverview(input: {
  currentMonth: string;
  today: string;
  currentMonthOnly: boolean;
  payables: Array<{
    id: number;
    description: string;
    dueDate: string;
    amountCents: number;
    paidAmountCents: number;
    status: string;
    accountId: number | null;
    categoryId: number | null;
    supplierId: number | null;
  }>;
  expenseTransactions: Array<{
    id: number;
    type: string;
    description: string;
    dueDate: string;
    amountCents: number;
    isSettled: boolean;
    accountId: number | null;
    categoryId: number | null;
    contactId: number | null;
  }>;
  invoices: Array<{
    id: number;
    creditCardId: number;
    referenceMonth: string;
    dueDate: string;
    totalCents: number;
    paidCents: number;
    status: string;
  }>;
  cards: Array<{ id: number; name: string; paymentAccountId: number | null }>;
}) {
  const cardMap = new Map(input.cards.map((c) => [c.id, c]));

  const allItems: UnifiedPayableItem[] = [];

  for (const p of input.payables) {
    const remaining = Math.max(0, p.amountCents - p.paidAmountCents);
    const derivedStatus =
      (p.status === 'pending' || p.status === 'scheduled' || p.status === 'partial') &&
      p.dueDate < input.today
        ? 'overdue'
        : p.status;
    allItems.push({
      id: p.id,
      rowKey: `payable_${p.id}`,
      source: 'payable',
      description: p.description,
      dueDate: p.dueDate,
      amountCents: p.amountCents,
      paidAmountCents: p.paidAmountCents,
      remainingCents: p.status === 'paid' || p.status === 'cancelled' ? 0 : remaining,
      status: derivedStatus,
      accountId: p.accountId,
      categoryId: p.categoryId,
      supplierId: p.supplierId,
    });
  }

  for (const tx of input.expenseTransactions) {
    if (tx.type !== 'expense' && tx.type !== 'invoice_payment') continue;
    // Include pending/unsettled expenses (and only settled ones if they are not already regular immediate expenses)
    if (tx.isSettled) continue;
    if (tx.amountCents <= 0) continue;
    const derivedStatus = tx.dueDate < input.today ? 'overdue' : 'pending';
    allItems.push({
      id: tx.id,
      rowKey: `tx_${tx.id}`,
      source: 'transaction',
      description: tx.description,
      dueDate: tx.dueDate,
      amountCents: tx.amountCents,
      paidAmountCents: 0,
      remainingCents: tx.amountCents,
      status: derivedStatus,
      accountId: tx.accountId,
      categoryId: tx.categoryId,
      supplierId: tx.contactId,
    });
  }

  for (const inv of input.invoices) {
    if (inv.totalCents <= 0) continue;
    const card = cardMap.get(inv.creditCardId);
    const remaining = inv.status === 'paid' ? 0 : Math.max(0, inv.totalCents - inv.paidCents);
    const derivedStatus =
      inv.status === 'paid'
        ? 'paid'
        : inv.dueDate < input.today
        ? 'overdue'
        : inv.paidCents > 0
        ? 'partial'
        : 'pending';
    allItems.push({
      id: inv.id,
      rowKey: `inv_${inv.id}`,
      source: 'invoice',
      description: `Fatura ${card?.name || 'Cartão'} (${inv.referenceMonth})`,
      dueDate: inv.dueDate,
      amountCents: inv.totalCents,
      paidAmountCents: inv.paidCents,
      remainingCents: remaining,
      status: derivedStatus,
      accountId: card?.paymentAccountId ?? null,
      categoryId: null,
      supplierId: null,
    });
  }

  const allSorted = allItems.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
  const scopedItems = input.currentMonthOnly
    ? allSorted.filter((item) => item.dueDate.startsWith(input.currentMonth))
    : allSorted;

  const summarize = (list: UnifiedPayableItem[]) => {
    let openTotalCents = 0;
    let billsCents = 0;
    let pendingTxCents = 0;
    let invoicesCents = 0;
    let openCount = 0;
    let overdueTotalCents = 0;
    let paidTotalCents = 0;

    for (const item of list) {
      paidTotalCents += item.paidAmountCents;
      if (item.status === 'paid' || item.status === 'cancelled' || item.remainingCents <= 0) continue;
      openTotalCents += item.remainingCents;
      openCount++;
      if (item.source === 'payable') billsCents += item.remainingCents;
      else if (item.source === 'transaction') pendingTxCents += item.remainingCents;
      else if (item.source === 'invoice') invoicesCents += item.remainingCents;

      if (item.status === 'overdue') {
        overdueTotalCents += item.remainingCents;
      }
    }

    return {
      openTotalCents,
      openCount,
      overdueTotalCents,
      paidTotalCents,
      breakdown: {
        billsCents,
        pendingTxCents,
        invoicesCents,
      },
    };
  };

  const scopedSummary = summarize(scopedItems);
  const allMonthsSummary = summarize(allSorted);

  return {
    currentMonth: input.currentMonth,
    currentMonthOnly: input.currentMonthOnly,
    items: scopedItems,
    summary: {
      ...scopedSummary,
      allMonthsOpenTotalCents: allMonthsSummary.openTotalCents,
      allMonthsOpenCount: allMonthsSummary.openCount,
    },
  };
}

export interface UnifiedReceivableItem {
  id: number;
  rowKey: string;
  source: 'receivable' | 'transaction';
  description: string;
  expectedDate: string;
  amountCents: number;
  receivedAmountCents: number;
  remainingCents: number;
  status: string;
  accountId: number | null;
  categoryId: number | null;
  clientId: number | null;
}

export function buildUnifiedReceivablesOverview(input: {
  currentMonth: string;
  baseMonth?: string;
  today: string;
  specificDate?: string | null;
  currentMonthOnly: boolean;
  receivables: Array<{
    id: number;
    description: string;
    expectedDate: string;
    amountCents: number;
    receivedAmountCents: number;
    status: string;
    accountId: number | null;
    categoryId: number | null;
    clientId: number | null;
  }>;
  incomeTransactions: Array<{
    id: number;
    type: string;
    description: string;
    dueDate: string;
    amountCents: number;
    isSettled: boolean;
    accountId: number | null;
    categoryId: number | null;
    contactId: number | null;
  }>;
}) {
  const baseMonth = input.baseMonth && /^\d{4}-\d{2}$/.test(input.baseMonth) ? input.baseMonth : input.currentMonth;
  const specificDate =
    input.specificDate && /^\d{4}-\d{2}-\d{2}$/.test(input.specificDate) ? input.specificDate : null;

  const allItems: UnifiedReceivableItem[] = [];

  for (const r of input.receivables) {
    const remaining = Math.max(0, r.amountCents - r.receivedAmountCents);
    const derivedStatus =
      (r.status === 'pending' || r.status === 'scheduled' || r.status === 'partial') &&
      r.expectedDate < input.today
        ? 'overdue'
        : r.status;
    allItems.push({
      id: r.id,
      rowKey: `receivable_${r.id}`,
      source: 'receivable',
      description: r.description,
      expectedDate: r.expectedDate,
      amountCents: r.amountCents,
      receivedAmountCents: r.receivedAmountCents,
      remainingCents: r.status === 'received' || r.status === 'cancelled' ? 0 : remaining,
      status: derivedStatus,
      accountId: r.accountId,
      categoryId: r.categoryId,
      clientId: r.clientId,
    });
  }

  for (const tx of input.incomeTransactions) {
    if (tx.type !== 'income') continue;
    if (tx.isSettled) continue;
    if (tx.amountCents <= 0) continue;
    const derivedStatus = tx.dueDate < input.today ? 'overdue' : 'pending';
    allItems.push({
      id: tx.id,
      rowKey: `tx_${tx.id}`,
      source: 'transaction',
      description: tx.description,
      expectedDate: tx.dueDate,
      amountCents: tx.amountCents,
      receivedAmountCents: 0,
      remainingCents: tx.amountCents,
      status: derivedStatus,
      accountId: tx.accountId,
      categoryId: tx.categoryId,
      clientId: tx.contactId,
    });
  }

  const allSorted = allItems.sort((a, b) => a.expectedDate.localeCompare(b.expectedDate) || a.id - b.id);

  const scopedItems = specificDate
    ? allSorted.filter((item) => item.expectedDate === specificDate)
    : input.currentMonthOnly
    ? allSorted.filter((item) => item.expectedDate.startsWith(baseMonth))
    : allSorted;

  const summarize = (list: UnifiedReceivableItem[]) => {
    let openTotalCents = 0;
    let billsCents = 0;
    let pendingTxCents = 0;
    let openCount = 0;
    let overdueTotalCents = 0;
    let overdueCount = 0;
    let receivedTotalCents = 0;
    let registeredTotalCents = 0;
    let registeredCount = 0;

    for (const item of list) {
      if (item.source === 'receivable') {
        registeredTotalCents += item.amountCents;
        registeredCount++;
      }
      receivedTotalCents += item.receivedAmountCents;
      if (item.status === 'received' || item.status === 'paid' || item.status === 'cancelled' || item.remainingCents <= 0) {
        continue;
      }
      openTotalCents += item.remainingCents;
      openCount++;
      if (item.source === 'receivable') billsCents += item.remainingCents;
      else pendingTxCents += item.remainingCents;

      if (item.status === 'overdue') {
        overdueTotalCents += item.remainingCents;
        overdueCount++;
      }
    }

    return {
      openTotalCents,
      openCount,
      overdueTotalCents,
      overdueCount,
      receivedTotalCents,
      registeredTotalCents,
      registeredOpenCents: billsCents,
      registeredCount,
      breakdown: {
        billsCents,
        pendingTxCents,
      },
    };
  };

  const scopedSummary = summarize(scopedItems);
  const allMonthsSummary = summarize(allSorted);

  return {
    currentMonth: input.currentMonth,
    baseMonth,
    today: input.today,
    specificDate,
    currentMonthOnly: input.currentMonthOnly,
    items: scopedItems,
    summary: {
      ...scopedSummary,
      allMonthsOpenTotalCents: allMonthsSummary.openTotalCents,
      allMonthsOpenCount: allMonthsSummary.openCount,
      allMonthsRegisteredTotalCents: allMonthsSummary.registeredTotalCents,
      allMonthsRegisteredOpenCents: allMonthsSummary.registeredOpenCents,
      allOverdueToDateCents: allMonthsSummary.overdueTotalCents,
      allOverdueToDateCount: allMonthsSummary.overdueCount,
    },
  };
}

export interface ThreeMonthHistoryInput {
  targetMonth: string;
  categories: Array<{ id: number; name: string; type: string }>;
  transactions: Array<{
    type: string;
    categoryId: number | null;
    amountCents: number;
    competenceDate: string;
  }>;
  cardInstallments: Array<{
    categoryId: number | null;
    amountCents: number;
    purchaseDate: string;
  }>;
  existingBudgets: Array<{
    id: number;
    categoryId: number | null;
    limitCents: number;
  }>;
}

export interface CategoryThreeMonthStat {
  categoryId: number;
  categoryName: string;
  monthlyCents: Array<{ month: string; spentCents: number }>;
  total3MonthsCents: number;
  average3MonthsCents: number;
  averageActiveMonthsCents: number;
  activeMonthsCount: number;
  trend: 'up' | 'down' | 'stable' | 'none';
  existingBudgetId: number | null;
  currentLimitCents: number | null;
}

export function aggregateThreeMonthSpendingHistory(input: ThreeMonthHistoryInput) {
  const priorMonths = [
    addMonthsToYYYYMM(input.targetMonth, -3),
    addMonthsToYYYYMM(input.targetMonth, -2),
    addMonthsToYYYYMM(input.targetMonth, -1),
  ];

  const hasSpendingInMonths = (months: string[]) => {
    const monthSet = new Set(months);
    const txFound = input.transactions.some(
      (t) => t.type === 'expense' && t.amountCents > 0 && monthSet.has(t.competenceDate.slice(0, 7))
    );
    if (txFound) return true;
    return input.cardInstallments.some(
      (c) => c.amountCents > 0 && monthSet.has(c.purchaseDate.slice(0, 7))
    );
  };

  // Prefer the 3 completed/preceding months; if empty and targetMonth already has expenses, include targetMonth
  const analyzedMonths =
    hasSpendingInMonths(priorMonths) || !hasSpendingInMonths([input.targetMonth])
      ? priorMonths
      : [
          addMonthsToYYYYMM(input.targetMonth, -2),
          addMonthsToYYYYMM(input.targetMonth, -1),
          input.targetMonth,
        ];

  const monthSet = new Set(analyzedMonths);
  const expenseCategories = input.categories.filter((c) => c.type === 'expense');

  // Group expenses by categoryId + month
  const spentByCatMonth = new Map<string, number>();
  let uncategorized3MonthsCents = 0;
  let total3MonthsSpentCents = 0;
  let total3MonthsIncomeCents = 0;

  for (const tx of input.transactions) {
    const m = tx.competenceDate.slice(0, 7);
    if (!monthSet.has(m) || tx.amountCents <= 0) continue;
    if (tx.type === 'income') {
      total3MonthsIncomeCents += tx.amountCents;
      continue;
    }
    if (tx.type !== 'expense') continue;

    total3MonthsSpentCents += tx.amountCents;
    if (!tx.categoryId) {
      uncategorized3MonthsCents += tx.amountCents;
      continue;
    }
    const key = `${tx.categoryId}:${m}`;
    spentByCatMonth.set(key, (spentByCatMonth.get(key) || 0) + tx.amountCents);
  }

  for (const inst of input.cardInstallments) {
    const m = inst.purchaseDate.slice(0, 7);
    if (!monthSet.has(m) || inst.amountCents <= 0) continue;

    total3MonthsSpentCents += inst.amountCents;
    if (!inst.categoryId) {
      uncategorized3MonthsCents += inst.amountCents;
      continue;
    }
    const key = `${inst.categoryId}:${m}`;
    spentByCatMonth.set(key, (spentByCatMonth.get(key) || 0) + inst.amountCents);
  }

  const budgetByCat = new Map<number, { id: number; limitCents: number }>();
  for (const b of input.existingBudgets) {
    if (b.categoryId !== null && !budgetByCat.has(b.categoryId)) {
      budgetByCat.set(b.categoryId, { id: b.id, limitCents: b.limitCents });
    }
  }

  const categoryStats: CategoryThreeMonthStat[] = expenseCategories.map((cat) => {
    const monthlyCents = analyzedMonths.map((m) => ({
      month: m,
      spentCents: spentByCatMonth.get(`${cat.id}:${m}`) || 0,
    }));
    const total3MonthsCents = monthlyCents.reduce((sum, item) => sum + item.spentCents, 0);
    const activeMonths = monthlyCents.filter((m) => m.spentCents > 0);
    const activeMonthsCount = activeMonths.length;
    const average3MonthsCents = Math.round(total3MonthsCents / 3);
    const averageActiveMonthsCents =
      activeMonthsCount > 0 ? Math.round(total3MonthsCents / activeMonthsCount) : 0;

    let trend: CategoryThreeMonthStat['trend'] = 'none';
    if (activeMonthsCount >= 2) {
      const first = activeMonths[0].spentCents;
      const last = activeMonths[activeMonths.length - 1].spentCents;
      const ratio = (last - first) / Math.max(1, first);
      trend = ratio > 0.1 ? 'up' : ratio < -0.1 ? 'down' : 'stable';
    } else if (activeMonthsCount === 1) {
      trend = 'stable';
    }

    const existing = budgetByCat.get(cat.id);
    return {
      categoryId: cat.id,
      categoryName: cat.name,
      monthlyCents,
      total3MonthsCents,
      average3MonthsCents,
      averageActiveMonthsCents,
      activeMonthsCount,
      trend,
      existingBudgetId: existing?.id ?? null,
      currentLimitCents: existing?.limitCents ?? null,
    };
  });

  return {
    analyzedMonths,
    hasSpendingData: total3MonthsSpentCents > 0,
    total3MonthsSpentCents,
    avgMonthlySpentCents: Math.round(total3MonthsSpentCents / 3),
    total3MonthsIncomeCents,
    avgMonthlyIncomeCents: Math.round(total3MonthsIncomeCents / 3),
    uncategorized3MonthsCents,
    categoryStats,
  };
}

const RULE_STOPWORDS = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'em',
  'na',
  'no',
  'nas',
  'nos',
  'a',
  'o',
  'as',
  'os',
  'e',
  'com',
  'para',
  'por',
  'ao',
  'um',
  'uma',
]);

export function normalizeRuleText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeRuleText(normalized: string): string[] {
  return normalized
    .split(' ')
    .filter((tok) => tok.length >= 2 && !RULE_STOPWORDS.has(tok));
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) {
    return 0.9;
  }
  if (Math.min(a.length, b.length) < 4) return 0;
  const dist = levenshteinDistance(a, b);
  return 1 - dist / maxLen;
}

export interface TransactionFillRuleCandidate {
  id: number;
  name: string;
  transactionType: string;
  matchMode: string;
  matchText: string;
  normalizedMatchText?: string | null;
  matchContactId?: number | null;
  fillDescription?: string | null;
  amountCents?: number | null;
  accountId?: number | null;
  categoryId?: number | null;
  subcategoryId?: number | null;
  costCenterId?: number | null;
  contactId?: number | null;
  paymentMethodId?: number | null;
  isSettled?: boolean | null;
  recurrenceType?: string | null;
  notes?: string | null;
  isActive?: boolean;
  usageCount?: number;
}

export interface FillRuleMatchResult<T extends TransactionFillRuleCandidate> {
  rule: T;
  score: number;
  matchReason: 'exact' | 'starts_with' | 'contains' | 'similar' | 'contact';
}

export function matchTransactionFillRule<T extends TransactionFillRuleCandidate>(
  rules: T[],
  input: {
    type: 'income' | 'expense';
    description: string;
    contactId?: number | null;
  }
): FillRuleMatchResult<T> | null {
  const normDesc = normalizeRuleText(input.description || '');
  const descTokens = tokenizeRuleText(normDesc);
  const contactId = input.contactId ? Number(input.contactId) : null;

  let best: FillRuleMatchResult<T> | null = null;

  for (const rule of rules) {
    if (rule.isActive === false) continue;
    if (rule.transactionType !== 'both' && rule.transactionType !== input.type) continue;

    const normRule = normalizeRuleText(rule.normalizedMatchText || rule.matchText || '');
    const normFillDesc = normalizeRuleText(rule.fillDescription || '');
    const mode = rule.matchMode || 'contains';
    let score = 0;
    let reason: FillRuleMatchResult<T>['matchReason'] | null = null;

    const scoreCandidatePhrase = (
      phrase: string,
      weightScale = 1
    ): { score: number; reason: FillRuleMatchResult<T>['matchReason'] } | null => {
      if (phrase.length < 2 || normDesc.length < 2) return null;
      if (normDesc === phrase) {
        return { score: Math.round((1000 + phrase.length) * weightScale), reason: 'exact' };
      }
      if (mode === 'starts_with' && normDesc.startsWith(phrase)) {
        return { score: Math.round((850 + phrase.length) * weightScale), reason: 'starts_with' };
      }
      if (mode === 'contains') {
        if (normDesc.includes(phrase)) {
          return { score: Math.round((700 + phrase.length) * weightScale), reason: 'contains' };
        }
        if (normDesc.length >= 3 && phrase.includes(normDesc)) {
          return { score: Math.round((520 + normDesc.length) * weightScale), reason: 'similar' };
        }
        const phraseTokens = tokenizeRuleText(phrase);
        if (phraseTokens.length > 0 && descTokens.length > 0) {
          let matchedWeight = 0;
          let strongMatches = 0;
          for (const rt of phraseTokens) {
            let bestTokSim = 0;
            for (const dt of descTokens) {
              const sim = tokenSimilarity(rt, dt);
              if (sim > bestTokSim) bestTokSim = sim;
            }
            if (bestTokSim >= 0.78) {
              matchedWeight += bestTokSim;
              if (rt.length >= 4) strongMatches++;
            }
          }
          const coverage = matchedWeight / phraseTokens.length;
          const reverseCoverage = matchedWeight / descTokens.length;
          if (
            strongMatches >= 1 &&
            (coverage >= 0.6 || (phraseTokens.length === 1 && coverage >= 0.78) || reverseCoverage >= 0.65)
          ) {
            return {
              score: Math.round((400 + coverage * 100 + strongMatches * 15) * weightScale),
              reason: 'similar',
            };
          }
        }
      }
      return null;
    };

    if (normDesc.length >= 2) {
      const ruleHit = scoreCandidatePhrase(normRule, 1);
      if (ruleHit) {
        score = ruleHit.score;
        reason = ruleHit.reason;
      }

      if (mode === 'contains' && (!reason || reason === 'similar')) {
        const keywordParts = (rule.matchText || '')
          .split(/[,;|]+/)
          .map((part) => normalizeRuleText(part))
          .filter((part) => part.length >= 2);
        for (const part of keywordParts) {
          const partHit = scoreCandidatePhrase(part, 0.95);
          if (partHit && partHit.score > score) {
            score = partHit.score;
            reason = partHit.reason;
          }
        }
      }

      if (mode === 'contains' && !reason && normFillDesc.length >= 2 && normFillDesc !== normRule) {
        const fillHit = scoreCandidatePhrase(normFillDesc, 0.85);
        if (fillHit) {
          score = fillHit.score;
          reason = fillHit.reason === 'exact' ? 'similar' : fillHit.reason;
        }
      }
    }

    // Contact-based matching (either standalone if rule has contact trigger, or boosting an existing text match)
    if (contactId && rule.matchContactId && Number(rule.matchContactId) === contactId) {
      if (score > 0) {
        score += 200;
      } else {
        score = 580;
        reason = 'contact';
      }
    }

    if (score > 0 && reason) {
      const candidateUsage = Number(rule.usageCount || 0);
      const bestUsage = best ? Number(best.rule.usageCount || 0) : 0;
      const isBetter =
        !best ||
        score > best.score ||
        (score === best.score && candidateUsage > bestUsage) ||
        (score === best.score && candidateUsage === bestUsage && rule.id > best.rule.id);

      if (isBetter) {
        best = { rule, score, matchReason: reason };
      }
    }
  }

  return best;
}

function resolveIsoDate(isoDate?: string): string {
  if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())) {
    return isoDate.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Converte YYYY-MM-DD para DD/MM/YYYY usando sempre a data atual quando não informada.
 */
export function formatDocumentDateBR(isoDate?: string): string {
  const resolved = resolveIsoDate(isoDate);
  const [y, m, d] = resolved.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Formata o número do documento no padrão NNN.DD/MM/YYYY (ex: 001.07/12/2026).
 */
export function formatDailyDocumentNumber(sequence: number, isoDate?: string): string {
  const safeSeq = Math.max(1, Math.floor(Number.isFinite(sequence) ? sequence : 1));
  const prefix = String(safeSeq).padStart(3, '0');
  return `${prefix}.${formatDocumentDateBR(isoDate)}`;
}

/**
 * Calcula o próximo número sequencial diário do documento com base nos documentos já lançados no mesmo dia.
 */
export function computeNextDailyDocumentNumber(
  existingDocNumbers: Array<string | null | undefined>,
  isoDate?: string
): {
  sequence: number;
  dateISO: string;
  dateBR: string;
  documentNumber: string;
} {
  const dateISO = resolveIsoDate(isoDate);
  const dateBR = formatDocumentDateBR(dateISO);
  const suffix = `.${dateBR}`;

  let maxSeq = 0;
  for (const raw of existingDocNumbers) {
    if (!raw) continue;
    const trimmed = String(raw).trim();
    if (!trimmed.endsWith(suffix)) continue;
    const prefix = trimmed.slice(0, trimmed.length - suffix.length);
    if (/^\d+$/.test(prefix)) {
      const parsed = Number.parseInt(prefix, 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  const sequence = maxSeq + 1;
  return {
    sequence,
    dateISO,
    dateBR,
    documentNumber: formatDailyDocumentNumber(sequence, dateISO),
  };
}

/**
 * Comparação alfabética em português (ignora maiúsculas/minúsculas e trata acentos corretamente).
 */
export function compareAlphabeticalPtBR(a?: string | null, b?: string | null): number {
  return String(a || '').trim().localeCompare(String(b || '').trim(), 'pt-BR', {
    sensitivity: 'base',
    numeric: true,
  });
}

/**
 * Ordena qualquer lista de registros com campo `name` (ex.: contatos, categorias, subcategorias) em ordem alfabética.
 */
export function sortByNameAlphabetical<T extends { name?: string | null }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => compareAlphabeticalPtBR(a.name, b.name));
}

/**
 * Ordena categorias e suas respectivas subcategorias em ordem alfabética.
 */
export function sortCategoriesAlphabetical<
  S extends { name?: string | null },
  T extends { name?: string | null; subcategories?: S[] }
>(items: readonly T[]): T[] {
  return sortByNameAlphabetical(items).map((cat) =>
    cat.subcategories
      ? {
          ...cat,
          subcategories: sortByNameAlphabetical(cat.subcategories),
        }
      : { ...cat }
  );
}

/**
 * Insere ou atualiza uma categoria e reorganiza toda a lista em ordem alfabética.
 */
export function upsertCategorySorted<
  S extends { id: number; name?: string | null },
  T extends { id: number; name?: string | null; subcategories?: S[] }
>(items: readonly T[], category: T): T[] {
  const exists = items.some((c) => c.id === category.id);
  const next = exists
    ? items.map((c) => (c.id === category.id ? { ...c, ...category } : c))
    : [...items, category];
  return sortCategoriesAlphabetical(next);
}

/**
 * Insere ou atualiza uma subcategoria dentro da categoria pai e reorganiza categorias e subcategorias em ordem alfabética.
 */
export function upsertSubcategorySorted<
  S extends { id: number; name?: string | null },
  T extends { id: number; name?: string | null; subcategories?: S[] }
>(items: readonly T[], categoryId: number, subcategory: S): T[] {
  const next = items.map((cat) => {
    if (cat.id !== categoryId) return cat;
    const currentSubs = cat.subcategories || [];
    const exists = currentSubs.some((s) => s.id === subcategory.id);
    const updatedSubs = exists
      ? currentSubs.map((s) => (s.id === subcategory.id ? { ...s, ...subcategory } : s))
      : [...currentSubs, subcategory];
    return {
      ...cat,
      subcategories: updatedSubs,
    };
  });
  return sortCategoriesAlphabetical(next);
}

export interface ExpenseDueTodayReminderItem {
  id: number;
  source: 'payable' | 'transaction' | 'invoice';
  description: string;
  dueDate: string;
  amountCents: number;
  accountId: number | null;
}

export interface CreditCardClosingReminderItem {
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
}

export interface HomeScreenReminders {
  referenceDate: string;
  expensesDueToday: ExpenseDueTodayReminderItem[];
  expensesDueTodayTotalCents: number;
  expensesDueTodayCount: number;
  cardClosingReminders: CreditCardClosingReminderItem[];
  totalRegisteredCards: number;
}

function diffIsoDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86400000);
}

/**
 * Constrói os lembretes da tela inicial sempre referenciados na data atualizada (`today`):
 * 1) Todas as despesas previstas vencendo na data atualizada (contas a pagar, despesas pendentes e faturas vencendo hoje)
 * 2) Fechamento de todos os cartões de crédito ativos cadastrados no sistema
 */
export function buildHomeScreenReminders(input: {
  today: string;
  payables: Array<{
    id: number;
    description: string;
    dueDate: string;
    amountCents: number;
    paidAmountCents: number;
    status: string;
    accountId: number | null;
  }>;
  expenseTransactions: Array<{
    id: number;
    type: string;
    description: string;
    dueDate: string;
    amountCents: number;
    isSettled: boolean;
    accountId: number;
  }>;
  cards: Array<{
    id: number;
    name: string;
    issuerBank: string;
    closingDay: number;
    dueDay: number;
    color: string;
    isArchived?: boolean;
  }>;
  invoices: Array<{
    id: number;
    creditCardId: number;
    referenceMonth: string;
    closingDate: string;
    dueDate: string;
    status: string;
    totalCents: number;
    paidCents: number;
  }>;
}): HomeScreenReminders {
  const referenceDate = resolveIsoDate(input.today);
  const cardMap = new Map(input.cards.map((c) => [c.id, c]));

  const expensesDueToday: ExpenseDueTodayReminderItem[] = [
    ...input.payables
      .filter((p) => p.status !== 'paid' && p.status !== 'cancelled' && p.dueDate === referenceDate)
      .map((p) => ({
        id: p.id,
        source: 'payable' as const,
        description: p.description,
        dueDate: p.dueDate,
        amountCents: Math.max(0, p.amountCents - p.paidAmountCents),
        accountId: p.accountId,
      }))
      .filter((i) => i.amountCents > 0),
    ...input.expenseTransactions
      .filter((t) => t.type === 'expense' && !t.isSettled && t.dueDate === referenceDate && t.amountCents > 0)
      .map((t) => ({
        id: t.id,
        source: 'transaction' as const,
        description: t.description,
        dueDate: t.dueDate,
        amountCents: t.amountCents,
        accountId: t.accountId,
      })),
    ...input.invoices
      .filter((inv) => inv.status !== 'paid' && inv.dueDate === referenceDate && inv.totalCents - inv.paidCents > 0)
      .map((inv) => {
        const card = cardMap.get(inv.creditCardId);
        return {
          id: inv.id,
          source: 'invoice' as const,
          description: `Fatura ${card?.name || 'Cartão'} (${inv.referenceMonth})`,
          dueDate: inv.dueDate,
          amountCents: Math.max(0, inv.totalCents - inv.paidCents),
          accountId: null,
        };
      }),
  ].sort((a, b) => b.amountCents - a.amountCents || compareAlphabeticalPtBR(a.description, b.description));

  const expensesDueTodayTotalCents = expensesDueToday.reduce((sum, item) => sum + item.amountCents, 0);

  const activeCards = input.cards.filter((c) => !c.isArchived);
  const cardClosingReminders: CreditCardClosingReminderItem[] = activeCards
    .map((card) => {
      const cardInvoices = input.invoices
        .filter((inv) => inv.creditCardId === card.id)
        .sort((a, b) => a.referenceMonth.localeCompare(b.referenceMonth));

      const openInvoice = cardInvoices.find((inv) => inv.status === 'open') || null;
      let referenceMonth: string;
      let closingDate: string;
      let dueDate: string;
      let invoiceId: number | null = null;
      let invoiceStatus = 'open';
      let invoiceTotalCents = 0;

      if (openInvoice) {
        referenceMonth = openInvoice.referenceMonth;
        closingDate = openInvoice.closingDate;
        dueDate = openInvoice.dueDate;
        invoiceId = openInvoice.id;
        invoiceStatus = openInvoice.status;
        invoiceTotalCents = Math.max(0, openInvoice.totalCents - openInvoice.paidCents);
      } else {
        let targetMonth = computeInvoiceMonth(referenceDate, card.closingDay);
        const existingInMonth = cardInvoices.find((inv) => inv.referenceMonth === targetMonth);
        if (existingInMonth && existingInMonth.status !== 'open') {
          targetMonth = addMonthsToYYYYMM(targetMonth, 1);
        }
        const computed = computeInvoiceDates(targetMonth, card.closingDay, card.dueDay);
        referenceMonth = targetMonth;
        closingDate = computed.closingDate;
        dueDate = computed.dueDate;
      }

      const daysUntilClosing = diffIsoDays(referenceDate, closingDate);
      const closingStatus: CreditCardClosingReminderItem['closingStatus'] =
        daysUntilClosing < 0
          ? 'overdue'
          : daysUntilClosing === 0
          ? 'today'
          : daysUntilClosing <= 5
          ? 'soon'
          : 'upcoming';

      return {
        cardId: card.id,
        cardName: card.name,
        issuerBank: card.issuerBank,
        color: card.color,
        closingDay: card.closingDay,
        dueDay: card.dueDay,
        referenceMonth,
        closingDate,
        dueDate,
        daysUntilClosing,
        closingStatus,
        invoiceId,
        invoiceStatus,
        invoiceTotalCents,
      };
    })
    .sort((a, b) => a.daysUntilClosing - b.daysUntilClosing || compareAlphabeticalPtBR(a.cardName, b.cardName));

  return {
    referenceDate,
    expensesDueToday,
    expensesDueTodayTotalCents,
    expensesDueTodayCount: expensesDueToday.length,
    cardClosingReminders,
    totalRegisteredCards: activeCards.length,
  };
}

export type LaunchDueStatusCode = 'settled' | 'overdue' | 'due_today' | 'due_soon' | 'upcoming';

export interface LaunchDueStatusResult {
  code: LaunchDueStatusCode;
  label: string;
  daysDiff: number;
}

/**
 * Classifica o status de um lançamento tendo como referência sua data de vencimento (`dueDate`)
 * comparada à data atual (`today`):
 * - Liquidado (`isSettled = true`): "Liquidado"
 * - Vencido / atrasado e não pago (`daysDiff < 0`): "Vencido há X dia(s)"
 * - Vencendo na data atual (`daysDiff === 0`): "Vence hoje"
 * - Dentro do prazo faltando <= 5 dias (`1 <= daysDiff <= 5`): "A vencer em X dia(s)"
 * - Dentro do prazo com > 5 dias (`daysDiff > 5`): "A vencer"
 */
export function classifyLaunchDueStatus(input: {
  isSettled?: boolean;
  dueDate?: string | null;
  today?: string | null;
}): LaunchDueStatusResult {
  if (input.isSettled) {
    return {
      code: 'settled',
      label: 'Liquidado',
      daysDiff: 0,
    };
  }

  const refToday = resolveIsoDate(input.today ?? undefined);
  const dueIso = /^\d{4}-\d{2}-\d{2}/.test(String(input.dueDate || ''))
    ? String(input.dueDate).slice(0, 10)
    : refToday;

  const daysDiff = diffIsoDays(refToday, dueIso);

  if (daysDiff < 0) {
    const overdueDays = Math.abs(daysDiff);
    return {
      code: 'overdue',
      label: `Vencido há ${overdueDays} ${overdueDays === 1 ? 'dia' : 'dias'}`,
      daysDiff,
    };
  }

  if (daysDiff === 0) {
    return {
      code: 'due_today',
      label: 'Vence hoje',
      daysDiff: 0,
    };
  }

  if (daysDiff <= 5) {
    return {
      code: 'due_soon',
      label: `A vencer em ${daysDiff} ${daysDiff === 1 ? 'dia' : 'dias'}`,
      daysDiff,
    };
  }

  return {
    code: 'upcoming',
    label: 'A vencer',
    daysDiff,
  };
}

export type OverdueItemSource = 'payable' | 'transaction' | 'invoice' | 'receivable';

export interface OverdueBillItem {
  rowKey: string;
  id: number;
  source: OverdueItemSource;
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

export function computeOverdueHubPaymentsSummary(input: {
  transactions: Array<{
    id: number;
    type: string;
    description: string;
    amountCents: number;
    dueDate: string;
    competenceDate?: string;
    settlementDate?: string | null;
    isSettled: boolean;
    accountId: number | null;
    categoryId: number | null;
    subcategoryId?: number | null;
    contactId: number | null;
    paymentMethodId?: number | null;
    documentNumber?: string | null;
    settlementSource?: string | null;
    notes?: string | null;
  }>;
  accounts?: Array<{ id: number; name: string }>;
}) {
  const accMap = new Map((input.accounts || []).map((a) => [a.id, a.name]));
  let paidOutflowsCents = 0;
  let receivedInflowsCents = 0;
  let paidCount = 0;
  let receivedCount = 0;

  const byAccountMap = new Map<
    number,
    { accountId: number; accountName: string; paidOutflowsCents: number; receivedInflowsCents: number; count: number }
  >();
  const history: OverdueHubSettledTx[] = [];

  for (const tx of input.transactions) {
    if (!tx.isSettled || tx.settlementSource !== 'overdue_hub' || tx.amountCents <= 0) continue;
    if (tx.type === 'transfer_in' || tx.type === 'transfer_out') continue;

    const accId = Number(tx.accountId || 0);
    const accName = accMap.get(accId) || 'Conta bancária';
    if (!byAccountMap.has(accId)) {
      byAccountMap.set(accId, {
        accountId: accId,
        accountName: accName,
        paidOutflowsCents: 0,
        receivedInflowsCents: 0,
        count: 0,
      });
    }
    const accBucket = byAccountMap.get(accId)!;
    accBucket.count++;

    if (tx.type === 'income') {
      receivedInflowsCents += tx.amountCents;
      receivedCount++;
      accBucket.receivedInflowsCents += tx.amountCents;
    } else {
      paidOutflowsCents += tx.amountCents;
      paidCount++;
      accBucket.paidOutflowsCents += tx.amountCents;
    }

    history.push({
      id: tx.id,
      type: tx.type,
      description: tx.description,
      amountCents: tx.amountCents,
      dueDate: tx.dueDate,
      settlementDate: tx.settlementDate || tx.competenceDate || tx.dueDate,
      accountId: accId,
      accountName: accName,
      categoryId: tx.categoryId,
      subcategoryId: tx.subcategoryId ?? null,
      contactId: tx.contactId,
      paymentMethodId: tx.paymentMethodId ?? null,
      documentNumber: tx.documentNumber ?? null,
      notes: tx.notes ?? null,
    });
  }

  history.sort((a, b) => b.settlementDate.localeCompare(a.settlementDate) || b.id - a.id);

  return {
    paidOutflowsCents,
    receivedInflowsCents,
    totalSettledAllCents: paidOutflowsCents + receivedInflowsCents,
    paidCount,
    receivedCount,
    totalCount: paidCount + receivedCount,
    byAccount: Array.from(byAccountMap.values()).sort((a, b) =>
      compareAlphabeticalPtBR(a.accountName, b.accountName)
    ),
    history,
  };
}

export function buildOverdueAccountsOverview(input: {
  today: string;
  accounts: Array<{ id: number; name: string }>;
  creditCards: Array<{ id: number; name: string; paymentAccountId: number | null }>;
  payables: Array<{
    id: number;
    description: string;
    dueDate: string;
    amountCents: number;
    paidAmountCents: number;
    status: string;
    accountId: number | null;
    categoryId: number | null;
    subcategoryId?: number | null;
    costCenterId?: number | null;
    supplierId: number | null;
    notes?: string | null;
  }>;
  receivables: Array<{
    id: number;
    description: string;
    expectedDate: string;
    amountCents: number;
    receivedAmountCents: number;
    status: string;
    accountId: number | null;
    categoryId: number | null;
    subcategoryId?: number | null;
    costCenterId?: number | null;
    clientId: number | null;
    notes?: string | null;
  }>;
  transactions: Array<{
    id: number;
    type: string;
    description: string;
    dueDate: string;
    competenceDate?: string;
    settlementDate?: string | null;
    amountCents: number;
    isSettled: boolean;
    accountId: number | null;
    categoryId: number | null;
    subcategoryId?: number | null;
    costCenterId?: number | null;
    contactId: number | null;
    paymentMethodId?: number | null;
    documentNumber?: string | null;
    settlementSource?: string | null;
    notes?: string | null;
  }>;
  invoices: Array<{
    id: number;
    creditCardId: number;
    referenceMonth: string;
    dueDate: string;
    totalCents: number;
    paidCents: number;
    status: string;
  }>;
}) {
  const refToday = resolveIsoDate(input.today);
  const accMap = new Map(input.accounts.map((a) => [a.id, a.name]));
  const cardMap = new Map(input.creditCards.map((c) => [c.id, c]));

  const items: OverdueBillItem[] = [];

  for (const p of input.payables) {
    if (p.status === 'paid' || p.status === 'cancelled') continue;
    const remainingCents = Math.max(0, p.amountCents - p.paidAmountCents);
    if (remainingCents <= 0 || p.dueDate >= refToday) continue;
    const daysOverdue = Math.max(1, diffIsoDays(p.dueDate, refToday));
    items.push({
      rowKey: `payable_${p.id}`,
      id: p.id,
      source: 'payable',
      direction: 'outflow',
      typeLabel: 'Conta a Pagar',
      description: p.description,
      dueDate: p.dueDate,
      daysOverdue,
      totalCents: p.amountCents,
      settledCents: p.paidAmountCents,
      remainingCents,
      status: p.paidAmountCents > 0 ? 'partial' : 'overdue',
      accountId: p.accountId,
      accountName: p.accountId ? accMap.get(p.accountId) || 'Conta não encontrada' : 'Sem conta vinculada',
      categoryId: p.categoryId,
      subcategoryId: p.subcategoryId ?? null,
      costCenterId: p.costCenterId ?? null,
      contactId: p.supplierId,
      paymentMethodId: null,
      documentNumber: null,
      notes: p.notes ?? null,
    });
  }

  for (const tx of input.transactions) {
    if (tx.isSettled || tx.amountCents <= 0) continue;
    if (tx.type === 'transfer_in' || tx.type === 'transfer_out') continue;
    if (tx.dueDate >= refToday) continue;
    const daysOverdue = Math.max(1, diffIsoDays(tx.dueDate, refToday));
    const isIncome = tx.type === 'income';
    items.push({
      rowKey: `transaction_${tx.id}`,
      id: tx.id,
      source: 'transaction',
      direction: isIncome ? 'inflow' : 'outflow',
      typeLabel: isIncome
        ? 'Receita Pendente'
        : tx.type === 'invoice_payment'
        ? 'Fatura Pendente'
        : 'Despesa Pendente',
      txType: tx.type,
      description: tx.description,
      dueDate: tx.dueDate,
      daysOverdue,
      totalCents: tx.amountCents,
      settledCents: 0,
      remainingCents: tx.amountCents,
      status: 'overdue',
      accountId: tx.accountId,
      accountName: tx.accountId ? accMap.get(tx.accountId) || 'Conta não encontrada' : 'Sem conta vinculada',
      categoryId: tx.categoryId,
      subcategoryId: tx.subcategoryId ?? null,
      costCenterId: tx.costCenterId ?? null,
      contactId: tx.contactId,
      paymentMethodId: tx.paymentMethodId ?? null,
      documentNumber: tx.documentNumber ?? null,
      notes: tx.notes ?? null,
    });
  }

  for (const inv of input.invoices) {
    if (inv.status === 'paid') continue;
    const remainingCents = Math.max(0, inv.totalCents - inv.paidCents);
    if (remainingCents <= 0 || inv.dueDate >= refToday) continue;
    const card = cardMap.get(inv.creditCardId);
    const accId = card?.paymentAccountId ?? null;
    const daysOverdue = Math.max(1, diffIsoDays(inv.dueDate, refToday));
    items.push({
      rowKey: `invoice_${inv.id}`,
      id: inv.id,
      source: 'invoice',
      direction: 'outflow',
      typeLabel: 'Fatura de Cartão',
      description: `Fatura ${card?.name || 'Cartão'} (${inv.referenceMonth})`,
      dueDate: inv.dueDate,
      daysOverdue,
      totalCents: inv.totalCents,
      settledCents: inv.paidCents,
      remainingCents,
      status: inv.paidCents > 0 ? 'partial' : 'overdue',
      accountId: accId,
      accountName: accId ? accMap.get(accId) || 'Conta não encontrada' : 'Cartão sem conta padrão',
      creditCardId: inv.creditCardId,
      categoryId: null,
      subcategoryId: null,
      costCenterId: null,
      contactId: null,
      paymentMethodId: null,
      documentNumber: null,
      notes: null,
    });
  }

  for (const r of input.receivables) {
    if (r.status === 'received' || r.status === 'cancelled') continue;
    const remainingCents = Math.max(0, r.amountCents - r.receivedAmountCents);
    if (remainingCents <= 0 || r.expectedDate >= refToday) continue;
    const daysOverdue = Math.max(1, diffIsoDays(r.expectedDate, refToday));
    items.push({
      rowKey: `receivable_${r.id}`,
      id: r.id,
      source: 'receivable',
      direction: 'inflow',
      typeLabel: 'Conta a Receber',
      description: r.description,
      dueDate: r.expectedDate,
      daysOverdue,
      totalCents: r.amountCents,
      settledCents: r.receivedAmountCents,
      remainingCents,
      status: r.receivedAmountCents > 0 ? 'partial' : 'overdue',
      accountId: r.accountId,
      accountName: r.accountId ? accMap.get(r.accountId) || 'Conta não encontrada' : 'Sem conta vinculada',
      categoryId: r.categoryId,
      subcategoryId: r.subcategoryId ?? null,
      costCenterId: r.costCenterId ?? null,
      contactId: r.clientId,
      paymentMethodId: null,
      documentNumber: null,
      notes: r.notes ?? null,
    });
  }

  items.sort((a, b) => b.daysOverdue - a.daysOverdue || b.remainingCents - a.remainingCents || a.id - b.id);

  let overdueOutflowsCents = 0;
  let overdueInflowsCents = 0;
  let overdueOutflowsCount = 0;
  let overdueInflowsCount = 0;

  let payablesCents = 0;
  let payablesCount = 0;
  let expenseTxCents = 0;
  let expenseTxCount = 0;
  let invoicesCents = 0;
  let invoicesCount = 0;
  let receivablesCents = 0;
  let receivablesCount = 0;
  let incomeTxCents = 0;
  let incomeTxCount = 0;

  const accountGroups = new Map<
    string,
    { accountId: number | null; accountName: string; outflowsCents: number; inflowsCents: number; count: number }
  >();

  for (const item of items) {
    if (item.direction === 'outflow') {
      overdueOutflowsCents += item.remainingCents;
      overdueOutflowsCount++;
    } else {
      overdueInflowsCents += item.remainingCents;
      overdueInflowsCount++;
    }

    if (item.source === 'payable') {
      payablesCents += item.remainingCents;
      payablesCount++;
    } else if (item.source === 'invoice') {
      invoicesCents += item.remainingCents;
      invoicesCount++;
    } else if (item.source === 'receivable') {
      receivablesCents += item.remainingCents;
      receivablesCount++;
    } else if (item.source === 'transaction') {
      if (item.direction === 'inflow') {
        incomeTxCents += item.remainingCents;
        incomeTxCount++;
      } else {
        expenseTxCents += item.remainingCents;
        expenseTxCount++;
      }
    }

    const accKey = item.accountId === null ? 'none' : String(item.accountId);
    if (!accountGroups.has(accKey)) {
      accountGroups.set(accKey, {
        accountId: item.accountId,
        accountName: item.accountName,
        outflowsCents: 0,
        inflowsCents: 0,
        count: 0,
      });
    }
    const g = accountGroups.get(accKey)!;
    g.count++;
    if (item.direction === 'outflow') g.outflowsCents += item.remainingCents;
    else g.inflowsCents += item.remainingCents;
  }

  const overdueHubPayments = computeOverdueHubPaymentsSummary({
    transactions: input.transactions,
    accounts: input.accounts,
  });

  return {
    today: refToday,
    items,
    summary: {
      overdueAllCents: overdueOutflowsCents + overdueInflowsCents,
      overdueOutflowsCents,
      overdueInflowsCents,
      overdueCount: items.length,
      overdueOutflowsCount,
      overdueInflowsCount,
      breakdown: {
        payablesCents,
        payablesCount,
        expenseTxCents,
        expenseTxCount,
        invoicesCents,
        invoicesCount,
        receivablesCents,
        receivablesCount,
        incomeTxCents,
        incomeTxCount,
      },
      totalsByAccount: Array.from(accountGroups.values()).sort(
        (a, b) => b.outflowsCents + b.inflowsCents - (a.outflowsCents + a.inflowsCents)
      ),
      overdueHubPayments,
    },
  };
}

export interface CardInstallmentRecord {
  id: number;
  creditCardId: number;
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

export type InstallmentEditScope = 'single' | 'following';

export function stripInstallmentSuffix(description: string): string {
  return String(description || '')
    .trim()
    .replace(/\s*\(\d+\s*\/\s*\d+\)\s*$/, '')
    .trim();
}

export function formatInstallmentDescriptionForScope(
  editedDescription: string,
  installmentNumber: number,
  totalInstallments: number
): string {
  const trimmed = String(editedDescription || '').trim();
  if (!trimmed) return '';
  if (totalInstallments <= 1) return trimmed;
  const base = stripInstallmentSuffix(trimmed) || trimmed;
  return `${base} (${installmentNumber}/${totalInstallments})`;
}

export function selectScopedInstallments<
  T extends {
    id: number;
    purchaseGroupId: string;
    installmentNumber: number;
    status: string;
  }
>(siblings: readonly T[], targetId: number, scope: InstallmentEditScope): {
  target: T | null;
  editable: T[];
  skippedPaidCount: number;
} {
  const target = siblings.find((item) => item.id === targetId) || null;
  if (!target) {
    return { target: null, editable: [], skippedPaidCount: 0 };
  }

  if (scope === 'single') {
    if (target.status === 'paid') {
      return { target, editable: [], skippedPaidCount: 1 };
    }
    return { target, editable: [target], skippedPaidCount: 0 };
  }

  const followingGroup = siblings
    .filter(
      (item) =>
        item.purchaseGroupId === target.purchaseGroupId &&
        item.installmentNumber >= target.installmentNumber
    )
    .sort((a, b) => a.installmentNumber - b.installmentNumber || a.id - b.id);

  const editable = followingGroup.filter((item) => item.status !== 'paid');
  const skippedPaidCount = followingGroup.length - editable.length;

  return { target, editable, skippedPaidCount };
}

export function planCardInstallmentUpdates(input: {
  siblings: readonly CardInstallmentRecord[];
  targetId: number;
  scope: InstallmentEditScope;
  patch: {
    description?: string;
    amountCents?: number;
    purchaseDate?: string;
    categoryId?: number | null;
    subcategoryId?: number | null;
    costCenterId?: number | null;
    notes?: string | null;
  };
}): {
  updates: Array<{
    id: number;
    invoiceId: number;
    installmentNumber: number;
    totalInstallments: number;
    previousAmountCents: number;
    description: string;
    amountCents: number;
    purchaseDate: string;
    categoryId: number | null;
    subcategoryId: number | null;
    costCenterId: number | null;
    notes: string | null;
  }>;
  affectedInvoiceIds: number[];
  limitDeltaCents: number;
  skippedPaidCount: number;
} {
  const { editable, skippedPaidCount } = selectScopedInstallments(
    input.siblings,
    input.targetId,
    input.scope
  );

  let limitDeltaCents = 0;
  const affectedInvoiceSet = new Set<number>();

  const updates = editable.map((inst) => {
    const nextDescription =
      input.patch.description !== undefined
        ? input.scope === 'following'
          ? formatInstallmentDescriptionForScope(
              input.patch.description,
              inst.installmentNumber,
              inst.totalInstallments
            )
          : String(input.patch.description).trim()
        : inst.description;

    const nextAmountCents =
      input.patch.amountCents !== undefined ? Math.round(input.patch.amountCents) : inst.amountCents;

    limitDeltaCents += nextAmountCents - inst.amountCents;
    affectedInvoiceSet.add(inst.invoiceId);

    return {
      id: inst.id,
      invoiceId: inst.invoiceId,
      installmentNumber: inst.installmentNumber,
      totalInstallments: inst.totalInstallments,
      previousAmountCents: inst.amountCents,
      description: nextDescription || inst.description,
      amountCents: nextAmountCents,
      purchaseDate:
        input.patch.purchaseDate !== undefined ? String(input.patch.purchaseDate) : inst.purchaseDate,
      categoryId:
        input.patch.categoryId !== undefined ? input.patch.categoryId : inst.categoryId,
      subcategoryId:
        input.patch.subcategoryId !== undefined ? input.patch.subcategoryId : inst.subcategoryId,
      costCenterId:
        input.patch.costCenterId !== undefined ? input.patch.costCenterId : inst.costCenterId,
      notes: input.patch.notes !== undefined ? input.patch.notes : inst.notes,
    };
  });

  return {
    updates,
    affectedInvoiceIds: Array.from(affectedInvoiceSet),
    limitDeltaCents,
    skippedPaidCount,
  };
}

export function planCardInstallmentDeletions(input: {
  siblings: readonly CardInstallmentRecord[];
  targetId: number;
  scope: InstallmentEditScope;
}): {
  idsToDelete: number[];
  affectedInvoiceIds: number[];
  deletedTotalCents: number;
  affectedMonths: string[];
  skippedPaidCount: number;
} {
  const { editable, skippedPaidCount } = selectScopedInstallments(
    input.siblings,
    input.targetId,
    input.scope
  );

  const idsToDelete = editable.map((item) => item.id);
  const affectedInvoiceIds = Array.from(new Set(editable.map((item) => item.invoiceId)));
  const deletedTotalCents = editable.reduce((sum, item) => sum + item.amountCents, 0);
  const affectedMonths = Array.from(
    new Set(editable.map((item) => item.purchaseDate.slice(0, 7)).filter(Boolean))
  );

  return {
    idsToDelete,
    affectedInvoiceIds,
    deletedTotalCents,
    affectedMonths,
    skippedPaidCount,
  };
}
