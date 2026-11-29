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
}

export function computeOpenPayablesAndReceivablesSummary(input: OpenSummaryInput) {
  let billPayablesCents = 0;
  let billPayablesPeriodCents = 0;
  let payablesCount = 0;

  for (const p of input.payables) {
    if (p.status === 'paid' || p.status === 'cancelled') continue;
    const rem = Math.max(0, p.amountCents - p.paidAmountCents);
    if (rem <= 0) continue;
    billPayablesCents += rem;
    payablesCount++;
    if (p.dueDate >= input.periodStart && p.dueDate <= input.periodEnd) {
      billPayablesPeriodCents += rem;
    }
  }

  let pendingTxPayablesCents = 0;
  let pendingTxPayablesPeriodCents = 0;
  let pendingTxReceivablesCents = 0;
  let pendingTxReceivablesPeriodCents = 0;
  let receivablesCount = 0;

  for (const tx of input.pendingTransactions) {
    if (tx.isSettled) continue;
    if (tx.amountCents <= 0) continue;
    if (tx.type === 'expense' || tx.type === 'invoice_payment') {
      pendingTxPayablesCents += tx.amountCents;
      payablesCount++;
      if (tx.dueDate >= input.periodStart && tx.dueDate <= input.periodEnd) {
        pendingTxPayablesPeriodCents += tx.amountCents;
      }
    } else if (tx.type === 'income') {
      pendingTxReceivablesCents += tx.amountCents;
      receivablesCount++;
      if (tx.dueDate >= input.periodStart && tx.dueDate <= input.periodEnd) {
        pendingTxReceivablesPeriodCents += tx.amountCents;
      }
    }
  }

  let unpaidInvoicesCents = 0;
  let unpaidInvoicesPeriodCents = 0;
  for (const inv of input.invoices) {
    if (inv.status === 'paid') continue;
    const rem = Math.max(0, inv.totalCents - inv.paidCents);
    if (rem <= 0) continue;
    unpaidInvoicesCents += rem;
    payablesCount++;
    if (inv.dueDate >= input.periodStart && inv.dueDate <= input.periodEnd) {
      unpaidInvoicesPeriodCents += rem;
    }
  }

  let billReceivablesCents = 0;
  let billReceivablesPeriodCents = 0;
  for (const r of input.receivables) {
    if (r.status === 'received' || r.status === 'cancelled') continue;
    const rem = Math.max(0, r.amountCents - r.receivedAmountCents);
    if (rem <= 0) continue;
    billReceivablesCents += rem;
    receivablesCount++;
    if (r.expectedDate >= input.periodStart && r.expectedDate <= input.periodEnd) {
      billReceivablesPeriodCents += rem;
    }
  }

  return {
    accountsPayableCents: billPayablesCents + pendingTxPayablesCents + unpaidInvoicesCents,
    accountsPayablePeriodCents: billPayablesPeriodCents + pendingTxPayablesPeriodCents + unpaidInvoicesPeriodCents,
    accountsPayableCount: payablesCount,
    accountsReceivableCents: billReceivablesCents + pendingTxReceivablesCents,
    accountsReceivablePeriodCents: billReceivablesPeriodCents + pendingTxReceivablesPeriodCents,
    accountsReceivableCount: receivablesCount,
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


