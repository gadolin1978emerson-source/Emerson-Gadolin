import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from '../../db/index.ts';
import {
  accounts,
  accountsPayable,
  accountsReceivable,
  assets,
  auditLogs,
  bankInstitutions,
  budgets,
  categories,
  contacts,
  costCenters,
  creditCardInvoices,
  creditCards,
  financialSettings,
  goals,
  liabilities,
  notifications,
  paymentMethods,
  systemVersions,
  transactions,
  userProfiles,
  users,
} from '../../db/schema.ts';
import { authenticateToken, requireAdmin, requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  buildHomeScreenReminders,
  compareAlphabeticalPtBR,
  computeAccountBalances,
  computeOpenPayablesAndReceivablesSummary,
  computeOverdueHubPaymentsSummary,
  computePercentageDelta,
  computePeriodTotals,
} from '../financeRules.ts';
import { broadcastSystemEvent, emitUserEvent, registerSseClient } from '../realtime.ts';
import { ensureGlobalSeeds } from '../seedService.ts';

export const analyticsSystemRouter = Router();

function resolveDateRange(period: string, customStart?: string, customEnd?: string) {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  if (period === 'today') return { start: today, end: today };
  if (period === '7d') {
    const s = new Date(now.getTime() - 6 * 86400000).toISOString().slice(0, 10);
    return { start: s, end: today };
  }
  if (period === '30d') {
    const s = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
    return { start: s, end: today };
  }
  if (period === '90d') {
    const s = new Date(now.getTime() - 89 * 86400000).toISOString().slice(0, 10);
    return { start: s, end: today };
  }
  if (period === 'prev_month') {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { start: d.toISOString().slice(0, 10), end: last.toISOString().slice(0, 10) };
  }
  if (period === 'year') {
    return { start: `${now.getUTCFullYear()}-01-01`, end: `${now.getUTCFullYear()}-12-31` };
  }
  if (period === 'custom' && customStart && customEnd) {
    return { start: customStart, end: customEnd };
  }

  // Default: current month
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  return { start: monthStart, end: lastDay };
}

function getPreviousDateRange(start: string, end: string) {
  const s = new Date(`${start}T00:00:00Z`).getTime();
  const e = new Date(`${end}T00:00:00Z`).getTime();
  const span = Math.max(86400000, e - s + 86400000);
  const prevEnd = new Date(s - 86400000).toISOString().slice(0, 10);
  const prevStart = new Date(s - span).toISOString().slice(0, 10);
  return { start: prevStart, end: prevEnd };
}

// ===== REALTIME SSE STREAM =====
analyticsSystemRouter.get('/realtime/stream', async (req, res) => {
  const token = String(req.query.token || '');
  const user = await authenticateToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const clientId = crypto.randomUUID();
  const cleanup = registerSseClient(user.id, clientId, res);

  res.write(`event: connected\ndata: ${JSON.stringify({ clientId, userId: user.id })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    cleanup();
  });
});

// ===== DASHBOARD =====
analyticsSystemRouter.get('/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const period = String(req.query.period || 'month');
    const { start, end } = resolveDateRange(
      period,
      req.query.startDate ? String(req.query.startDate) : undefined,
      req.query.endDate ? String(req.query.endDate) : undefined
    );
    const prevRange = getPreviousDateRange(start, end);

    const [
      userAccounts,
      allTxs,
      userPayables,
      userReceivables,
      userCats,
      institutions,
      userAssets,
      userLiabilities,
      userCards,
      userInvoices,
      userSettingsRows,
    ] = await Promise.all([
      db.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)),
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)),
      db.select().from(categories).where(eq(categories.userId, userId)),
      db.select().from(bankInstitutions),
      db.select().from(assets).where(eq(assets.userId, userId)),
      db.select().from(liabilities).where(eq(liabilities.userId, userId)),
      db.select().from(creditCards).where(eq(creditCards.userId, userId)),
      db.select().from(creditCardInvoices).where(eq(creditCardInvoices.userId, userId)),
      db.select().from(financialSettings).where(eq(financialSettings.userId, userId)).limit(1),
    ]);

    const payablesCurrentMonthOnly = userSettingsRows[0]?.payablesCurrentMonthOnly ?? true;
    const receivablesCurrentMonthOnly = userSettingsRows[0]?.receivablesCurrentMonthOnly ?? true;
    const currentMonthYYYYMM = new Date().toISOString().slice(0, 7);

    const instMap = new Map(institutions.map((i) => [i.id, i]));
    const catMap = new Map(userCats.map((c) => [c.id, c]));
    const cardMap = new Map(userCards.map((c) => [c.id, c]));

    // Account balances
    let totalCurrentBalanceCents = 0;
    let totalProjectedBalanceCents = 0;
    const accountCards = userAccounts.map((acc) => {
      const accTxs = allTxs.filter((t) => t.accountId === acc.id);
      const { currentBalanceCents, projectedBalanceCents } = computeAccountBalances(acc.initialBalanceCents, accTxs);
      totalCurrentBalanceCents += currentBalanceCents;
      totalProjectedBalanceCents += projectedBalanceCents;

      const periodDeltaCents = accTxs
        .filter((t) => t.isSettled && t.competenceDate >= start && t.competenceDate <= end)
        .reduce((s, t) => s + (t.type === 'income' || t.type === 'transfer_in' ? t.amountCents : -t.amountCents), 0);

      return {
        ...acc,
        institution: acc.institutionId ? instMap.get(acc.institutionId) || null : null,
        currentBalanceCents,
        projectedBalanceCents,
        periodDeltaCents,
      };
    });

    const periodTxs = allTxs.filter((t) => t.competenceDate >= start && t.competenceDate <= end);
    const prevTxs = allTxs.filter((t) => t.competenceDate >= prevRange.start && t.competenceDate <= prevRange.end);

    const periodTotals = computePeriodTotals(periodTxs);
    const prevTotals = computePeriodTotals(prevTxs);

    const pendingPayables = userPayables.filter((p) => p.status !== 'paid' && p.status !== 'cancelled');
    const pendingReceivables = userReceivables.filter((r) => r.status !== 'received' && r.status !== 'cancelled');
    const pendingTxs = allTxs.filter(
      (t) => !t.isSettled && t.type !== 'transfer_in' && t.type !== 'transfer_out'
    );
    const unpaidInvoices = userInvoices.filter(
      (inv) => inv.status !== 'paid' && inv.totalCents - inv.paidCents > 0
    );

    const openSummary = computeOpenPayablesAndReceivablesSummary({
      payables: userPayables,
      receivables: userReceivables,
      pendingTransactions: pendingTxs,
      invoices: userInvoices,
      periodStart: start,
      periodEnd: end,
      currentMonth: currentMonthYYYYMM,
    });

    // Keep mathematical identity: Saldo Atual + Contas a Receber - Contas a Pagar = Saldo Projetado
    const projectedWithBillsCents = totalProjectedBalanceCents + openSummary.projectedExtraDeltaCents;

    // Expenses by category chart
    const expenseByCat = new Map<string, { name: string; color: string; value: number }>();
    for (const tx of periodTxs) {
      if (tx.type !== 'expense' && tx.type !== 'invoice_payment') continue;
      const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
      const key = cat ? cat.name : 'Faturas / Outros';
      const color = cat ? cat.color : '#64748B';
      const entry = expenseByCat.get(key) || { name: key, color, value: 0 };
      entry.value += tx.amountCents;
      expenseByCat.set(key, entry);
    }

    // Monthly Income vs Expense & Cash Flow (last 6 months)
    const now = new Date();
    const monthlySeries: Array<{
      month: string;
      label: string;
      incomeCents: number;
      expenseCents: number;
      balanceCents: number;
      netWorthCents: number;
    }> = [];

    const fixedAssetsCents = userAssets.reduce((s, a) => s + a.currentValueCents, 0);
    const fixedLiabilitiesCents = userLiabilities.reduce((s, l) => s + l.totalBalanceCents, 0);
    const baseInitialAccounts = userAccounts.reduce((s, a) => s + a.initialBalanceCents, 0);

    for (let i = 5; i >= 0; i--) {
      const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const ym = dt.toISOString().slice(0, 7);
      const label = dt.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      const mTxs = allTxs.filter((t) => t.competenceDate.startsWith(ym));
      const mTot = computePeriodTotals(mTxs);

      // Cumulative account balance up to end of month ym
      const upToMonth = allTxs.filter((t) => t.competenceDate <= `${ym}-31` && t.isSettled);
      const cumDelta = upToMonth.reduce(
        (s, t) => s + (t.type === 'income' || t.type === 'transfer_in' ? t.amountCents : -t.amountCents),
        0
      );
      const monthBalance = baseInitialAccounts + cumDelta;

      monthlySeries.push({
        month: ym,
        label,
        incomeCents: mTot.incomeSettledCents,
        expenseCents: mTot.expenseSettledCents,
        balanceCents: monthBalance,
        netWorthCents: monthBalance + fixedAssetsCents - fixedLiabilitiesCents,
      });
    }

    // Upcoming due items & home screen reminders (always referenced on updated current date)
    const rawToday = typeof req.query.today === 'string' ? req.query.today.trim() : '';
    const todayStr = /^\d{4}-\d{2}-\d{2}$/.test(rawToday) ? rawToday : now.toISOString().slice(0, 10);
    const [ty, tm, td] = todayStr.split('-').map(Number);
    const baseTodayUtc = new Date(Date.UTC(ty, tm - 1, td));
    const tomorrowStr = new Date(baseTodayUtc.getTime() + 86400000).toISOString().slice(0, 10);
    const next7Str = new Date(baseTodayUtc.getTime() + 7 * 86400000).toISOString().slice(0, 10);

    const reminders = buildHomeScreenReminders({
      today: todayStr,
      payables: userPayables,
      expenseTransactions: allTxs,
      cards: userCards,
      invoices: userInvoices,
    });

    const upcomingItems = [
      ...pendingPayables
        .filter((p) => p.amountCents - p.paidAmountCents > 0)
        .map((p) => ({
          id: p.id,
          source: 'payable' as const,
          kind: 'payable' as const,
          description: p.description,
          dueDate: p.dueDate,
          amountCents: p.amountCents - p.paidAmountCents,
          accountId: p.accountId,
        })),
      ...pendingReceivables
        .filter((r) => r.amountCents - r.receivedAmountCents > 0)
        .map((r) => ({
          id: r.id,
          source: 'receivable' as const,
          kind: 'receivable' as const,
          description: r.description,
          dueDate: r.expectedDate,
          amountCents: r.amountCents - r.receivedAmountCents,
          accountId: r.accountId,
        })),
      ...pendingTxs
        .filter((t) => t.amountCents > 0)
        .map((t) => ({
          id: t.id,
          source: 'transaction' as const,
          kind: (t.type === 'income' ? 'receivable' : 'payable') as 'payable' | 'receivable',
          description: t.description,
          dueDate: t.dueDate,
          amountCents: t.amountCents,
          accountId: t.accountId,
        })),
      ...unpaidInvoices.map((inv) => {
        const card = cardMap.get(inv.creditCardId);
        return {
          id: inv.id,
          source: 'invoice' as const,
          kind: 'payable' as const,
          description: `Fatura ${card?.name || 'Cartão'} (${inv.referenceMonth})`,
          dueDate: inv.dueDate,
          amountCents: Math.max(0, inv.totalCents - inv.paidCents),
          accountId: card?.paymentAccountId ?? null,
        };
      }),
    ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const upcomingGroups = {
      overdue: upcomingItems.filter((i) => i.dueDate < todayStr),
      today: upcomingItems.filter((i) => i.dueDate === todayStr),
      tomorrow: upcomingItems.filter((i) => i.dueDate === tomorrowStr),
      next7Days: upcomingItems.filter((i) => i.dueDate > tomorrowStr && i.dueDate <= next7Str),
    };

    const visibleUpcoming = [
      ...upcomingGroups.overdue,
      ...upcomingGroups.today,
      ...upcomingGroups.tomorrow,
      ...upcomingGroups.next7Days,
    ];
    const upcomingPayableTotalCents = visibleUpcoming
      .filter((i) => i.kind === 'payable')
      .reduce((s, i) => s + i.amountCents, 0);
    const upcomingReceivableTotalCents = visibleUpcoming
      .filter((i) => i.kind === 'receivable')
      .reduce((s, i) => s + i.amountCents, 0);

    const recentTransactions = [...allTxs]
      .sort((a, b) => b.competenceDate.localeCompare(a.competenceDate) || b.id - a.id)
      .slice(0, 10);

    return res.json({
      period: { start, end },
      kpis: {
        currentBalanceCents: totalCurrentBalanceCents,
        projectedBalanceCents: projectedWithBillsCents,
        totalIncomeCents: periodTotals.incomeSettledCents,
        incomeDeltaPercent: computePercentageDelta(periodTotals.incomeSettledCents, prevTotals.incomeSettledCents),
        totalExpenseCents: periodTotals.expenseSettledCents,
        expenseDeltaPercent: computePercentageDelta(periodTotals.expenseSettledCents, prevTotals.expenseSettledCents),
        accountsPayableCents: payablesCurrentMonthOnly
          ? openSummary.currentMonthPayablesCents
          : openSummary.accountsPayableCents,
        accountsPayablePeriodCents: openSummary.accountsPayablePeriodCents,
        accountsPayableAllMonthsCents: openSummary.accountsPayableCents,
        accountsPayableCount: payablesCurrentMonthOnly
          ? openSummary.currentMonthPayablesCount
          : openSummary.accountsPayableCount,
        payablesCurrentMonthOnly,
        accountsReceivableCents: receivablesCurrentMonthOnly
          ? openSummary.currentMonthReceivablesCents
          : openSummary.accountsReceivableCents,
        accountsReceivablePeriodCents: openSummary.accountsReceivablePeriodCents,
        accountsReceivableAllMonthsCents: openSummary.accountsReceivableCents,
        accountsReceivableCount: receivablesCurrentMonthOnly
          ? openSummary.currentMonthReceivablesCount
          : openSummary.accountsReceivableCount,
        receivablesCurrentMonthOnly,
        payablesBreakdown: payablesCurrentMonthOnly
          ? openSummary.currentMonthPayablesBreakdown
          : openSummary.payablesBreakdown,
        receivablesBreakdown: receivablesCurrentMonthOnly
          ? openSummary.currentMonthReceivablesBreakdown
          : openSummary.receivablesBreakdown,
      },
      accountCards,
      charts: {
        expenseByCategory: Array.from(expenseByCat.values()),
        monthlySeries,
      },
      recentTransactions,
      upcomingGroups,
      upcomingSummary: {
        payableTotalCents: upcomingPayableTotalCents,
        receivableTotalCents: upcomingReceivableTotalCents,
        netCents: upcomingReceivableTotalCents - upcomingPayableTotalCents,
      },
      reminders,
      overdueHubPayments: computeOverdueHubPaymentsSummary({
        transactions: allTxs,
        accounts: userAccounts,
      }),
      hasDemoData: userAccounts.some((a) => a.isDemoData) || allTxs.some((t) => t.isDemoData),
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    return res.status(500).json({ error: 'Erro ao carregar painel principal.' });
  }
});

// ===== CASH FLOW =====
analyticsSystemRouter.get('/cash-flow', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const startDate = String(req.query.startDate || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
    const endDate = String(req.query.endDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));

    const [userAccounts, allTxs, payables, receivables] = await Promise.all([
      db.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false))),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)),
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)),
    ]);

    let runningBalanceCents = userAccounts.reduce((s, a) => s + a.initialBalanceCents, 0);
    for (const tx of allTxs) {
      if (tx.type === 'transfer_in' || tx.type === 'transfer_out') continue;
      const d = tx.settlementDate || tx.dueDate;
      if (d < startDate && tx.isSettled) {
        runningBalanceCents += tx.type === 'income' ? tx.amountCents : -tx.amountCents;
      }
    }

    const dayMap = new Map<
      string,
      { date: string; realizedInCents: number; realizedOutCents: number; projectedInCents: number; projectedOutCents: number }
    >();

    const ensureDay = (d: string) => {
      if (!dayMap.has(d)) {
        dayMap.set(d, { date: d, realizedInCents: 0, realizedOutCents: 0, projectedInCents: 0, projectedOutCents: 0 });
      }
      return dayMap.get(d)!;
    };

    for (const tx of allTxs) {
      if (tx.type === 'transfer_in' || tx.type === 'transfer_out') continue;
      const d = tx.settlementDate || tx.dueDate;
      if (d < startDate || d > endDate) continue;
      const bucket = ensureDay(d);
      if (tx.isSettled) {
        if (tx.type === 'income') bucket.realizedInCents += tx.amountCents;
        else bucket.realizedOutCents += tx.amountCents;
      } else {
        if (tx.type === 'income') bucket.projectedInCents += tx.amountCents;
        else bucket.projectedOutCents += tx.amountCents;
      }
    }

    for (const p of payables) {
      if (p.status === 'paid' || p.status === 'cancelled') continue;
      if (p.dueDate >= startDate && p.dueDate <= endDate) {
        ensureDay(p.dueDate).projectedOutCents += p.amountCents - p.paidAmountCents;
      }
    }

    for (const r of receivables) {
      if (r.status === 'received' || r.status === 'cancelled') continue;
      if (r.expectedDate >= startDate && r.expectedDate <= endDate) {
        ensureDay(r.expectedDate).projectedInCents += r.amountCents - r.receivedAmountCents;
      }
    }

    const sortedDays = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    const series = sortedDays.map((d) => {
      const totalIn = d.realizedInCents + d.projectedInCents;
      const totalOut = d.realizedOutCents + d.projectedOutCents;
      const dailyResultCents = totalIn - totalOut;
      runningBalanceCents += dailyResultCents;
      return {
        ...d,
        totalInCents: totalIn,
        totalOutCents: totalOut,
        dailyResultCents,
        accumulatedBalanceCents: runningBalanceCents,
      };
    });

    return res.json({ startDate, endDate, series });
  } catch (error) {
    console.error('Cash flow error:', error);
    return res.status(500).json({ error: 'Erro ao calcular fluxo de caixa.' });
  }
});

// ===== DRE PESSOAL & REPORTS =====
analyticsSystemRouter.get('/reports/dre', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const year = String(req.query.year || new Date().getUTCFullYear());

    const [allTxs, userCats] = await Promise.all([
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(categories).where(eq(categories.userId, userId)),
    ]);

    const yearTxs = allTxs.filter(
      (t) => t.competenceDate.startsWith(year) && t.type !== 'transfer_in' && t.type !== 'transfer_out'
    );

    const catMap = new Map(userCats.map((c) => [c.id, c]));
    const rowsByCategory = new Map<string, { categoryName: string; type: string; months: number[]; totalCents: number }>();

    for (const tx of yearTxs) {
      const monthIdx = Math.min(11, Math.max(0, Number(tx.competenceDate.slice(5, 7)) - 1));
      const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
      const type = tx.type === 'income' ? 'income' : 'expense';
      const name = cat ? cat.name : tx.type === 'invoice_payment' ? 'Faturas de Cartão' : 'Sem Categoria';
      const key = `${type}:${name}`;
      if (!rowsByCategory.has(key)) {
        rowsByCategory.set(key, { categoryName: name, type, months: Array(12).fill(0), totalCents: 0 });
      }
      const entry = rowsByCategory.get(key)!;
      entry.months[monthIdx] += tx.amountCents;
      entry.totalCents += tx.amountCents;
    }

    const incomeRows = Array.from(rowsByCategory.values())
      .filter((r) => r.type === 'income')
      .sort((a, b) => compareAlphabeticalPtBR(a.categoryName, b.categoryName));
    const expenseRows = Array.from(rowsByCategory.values())
      .filter((r) => r.type === 'expense')
      .sort((a, b) => compareAlphabeticalPtBR(a.categoryName, b.categoryName));

    const monthlyIncome = Array(12).fill(0);
    const monthlyExpense = Array(12).fill(0);
    for (const r of incomeRows) r.months.forEach((v, idx) => (monthlyIncome[idx] += v));
    for (const r of expenseRows) r.months.forEach((v, idx) => (monthlyExpense[idx] += v));
    const monthlyNet = monthlyIncome.map((inc, idx) => inc - monthlyExpense[idx]);

    return res.json({
      year,
      incomeRows,
      expenseRows,
      monthlyIncome,
      monthlyExpense,
      monthlyNet,
      totalIncomeCents: monthlyIncome.reduce((a, b) => a + b, 0),
      totalExpenseCents: monthlyExpense.reduce((a, b) => a + b, 0),
      netResultCents: monthlyNet.reduce((a, b) => a + b, 0),
    });
  } catch (error) {
    console.error('DRE error:', error);
    return res.status(500).json({ error: 'Erro ao gerar DRE Pessoal.' });
  }
});

// ===== CALENDAR =====
analyticsSystemRouter.get('/calendar', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));

    const [txs, payables, receivables, invoices, userGoals] = await Promise.all([
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)),
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)),
      db.select().from(creditCardInvoices).where(eq(creditCardInvoices.userId, userId)),
      db.select().from(goals).where(eq(goals.userId, userId)),
    ]);

    const events: Array<{ id: string; date: string; title: string; kind: string; amountCents: number; status?: string }> = [];

    for (const t of txs) {
      if (t.dueDate.startsWith(month)) {
        events.push({
          id: `tx_${t.id}`,
          date: t.dueDate,
          title: t.description,
          kind: t.type,
          amountCents: t.amountCents,
          status: t.isSettled ? 'settled' : 'pending',
        });
      }
    }
    for (const p of payables) {
      if (p.dueDate.startsWith(month) && p.status !== 'paid') {
        events.push({
          id: `ap_${p.id}`,
          date: p.dueDate,
          title: `A Pagar: ${p.description}`,
          kind: 'payable',
          amountCents: p.amountCents - p.paidAmountCents,
          status: p.status,
        });
      }
    }
    for (const r of receivables) {
      if (r.expectedDate.startsWith(month) && r.status !== 'received') {
        events.push({
          id: `ar_${r.id}`,
          date: r.expectedDate,
          title: `A Receber: ${r.description}`,
          kind: 'receivable',
          amountCents: r.amountCents - r.receivedAmountCents,
          status: r.status,
        });
      }
    }
    for (const inv of invoices) {
      if (inv.dueDate.startsWith(month) && inv.totalCents > 0) {
        events.push({
          id: `inv_${inv.id}`,
          date: inv.dueDate,
          title: `Vencimento Fatura (${inv.referenceMonth})`,
          kind: 'invoice',
          amountCents: inv.totalCents,
          status: inv.status,
        });
      }
    }
    for (const g of userGoals) {
      if (g.targetDate.startsWith(month)) {
        events.push({
          id: `goal_${g.id}`,
          date: g.targetDate,
          title: `Meta: ${g.name}`,
          kind: 'goal',
          amountCents: g.targetAmountCents,
          status: g.status,
        });
      }
    }

    return res.json(events);
  } catch (error) {
    console.error('Calendar error:', error);
    return res.status(500).json({ error: 'Erro ao carregar calendário financeiro.' });
  }
});

// ===== NOTIFICATIONS =====
analyticsSystemRouter.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const list = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(100);
    return res.json(list);
  } catch (error) {
    console.error('Get notifications error:', error);
    return res.status(500).json({ error: 'Erro ao carregar notificações.' });
  }
});

analyticsSystemRouter.post('/notifications/mark-read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = req.body?.id ? Number(req.body.id) : null;
    if (id) {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
    } else {
      await db.update(notifications).set({ isRead: true }).where(eq(notifications.userId, userId));
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Mark read error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar notificações.' });
  }
});

analyticsSystemRouter.delete('/notifications/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .delete(notifications)
      .where(and(eq(notifications.id, Number(req.params.id)), eq(notifications.userId, req.authUser!.id)));
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete notification error:', error);
    return res.status(500).json({ error: 'Erro ao excluir notificação.' });
  }
});

// ===== SETTINGS =====
analyticsSystemRouter.get('/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [settings] = await db
      .select()
      .from(financialSettings)
      .where(eq(financialSettings.userId, req.authUser!.id))
      .limit(1);
    return res.json(settings || null);
  } catch (error) {
    console.error('Get settings error:', error);
    return res.status(500).json({ error: 'Erro ao carregar preferências.' });
  }
});

analyticsSystemRouter.patch('/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (Array.isArray(req.body?.notifyDaysBefore)) {
      updates.notifyDaysBefore = JSON.stringify(req.body.notifyDaysBefore.map(Number));
    }
    if (req.body?.browserNotifications !== undefined) updates.browserNotifications = Boolean(req.body.browserNotifications);
    if (req.body?.autoCloseInvoices !== undefined) updates.autoCloseInvoices = Boolean(req.body.autoCloseInvoices);
    if (req.body?.payablesCurrentMonthOnly !== undefined) updates.payablesCurrentMonthOnly = Boolean(req.body.payablesCurrentMonthOnly);
    if (req.body?.receivablesCurrentMonthOnly !== undefined) updates.receivablesCurrentMonthOnly = Boolean(req.body.receivablesCurrentMonthOnly);
    if (req.body?.fiscalStartDay !== undefined) updates.fiscalStartDay = Number(req.body.fiscalStartDay);

    const [updated] = await db
      .update(financialSettings)
      .set(updates)
      .where(eq(financialSettings.userId, userId))
      .returning();
    return res.json(updated);
  } catch (error) {
    console.error('Update settings error:', error);
    return res.status(500).json({ error: 'Erro ao salvar preferências.' });
  }
});

// ===== BACKUP & RESTORE =====
analyticsSystemRouter.get('/backup/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const [
      userAccounts,
      userCategories,
      userCostCenters,
      userPaymentMethods,
      userContacts,
      userTransactions,
      userPayables,
      userReceivables,
      userCards,
      userBudgets,
      userGoals,
      userAssets,
      userLiabilities,
    ] = await Promise.all([
      db.select().from(accounts).where(eq(accounts.userId, userId)),
      db.select().from(categories).where(eq(categories.userId, userId)),
      db.select().from(costCenters).where(eq(costCenters.userId, userId)),
      db.select().from(paymentMethods).where(eq(paymentMethods.userId, userId)),
      db.select().from(contacts).where(eq(contacts.userId, userId)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)),
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)),
      db.select().from(creditCards).where(eq(creditCards.userId, userId)),
      db.select().from(budgets).where(eq(budgets.userId, userId)),
      db.select().from(goals).where(eq(goals.userId, userId)),
      db.select().from(assets).where(eq(assets.userId, userId)),
      db.select().from(liabilities).where(eq(liabilities.userId, userId)),
    ]);

    return res.json({
      exportedAt: new Date().toISOString(),
      app: 'KendyWeb',
      version: '1.0.0',
      data: {
        accounts: userAccounts,
        categories: userCategories,
        costCenters: userCostCenters,
        paymentMethods: userPaymentMethods,
        contacts: userContacts,
        transactions: userTransactions,
        accountsPayable: userPayables,
        accountsReceivable: userReceivables,
        creditCards: userCards,
        budgets: userBudgets,
        goals: userGoals,
        assets: userAssets,
        liabilities: userLiabilities,
      },
    });
  } catch (error) {
    console.error('Export backup error:', error);
    return res.status(500).json({ error: 'Erro ao exportar backup.' });
  }
});

analyticsSystemRouter.post('/backup/restore', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const payload = req.body?.data;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ error: 'Arquivo de backup inválido.' });
    }

    let restoredCount = 0;
    if (Array.isArray(payload.assets)) {
      for (const a of payload.assets) {
        if (a.name && typeof a.currentValueCents === 'number') {
          await db.insert(assets).values({
            userId,
            name: String(a.name),
            assetType: String(a.assetType || 'outro'),
            currentValueCents: a.currentValueCents,
            notes: a.notes ? String(a.notes) : null,
          });
          restoredCount++;
        }
      }
    }
    if (Array.isArray(payload.liabilities)) {
      for (const l of payload.liabilities) {
        if (l.name && typeof l.totalBalanceCents === 'number') {
          await db.insert(liabilities).values({
            userId,
            name: String(l.name),
            liabilityType: String(l.liabilityType || 'outro'),
            totalBalanceCents: l.totalBalanceCents,
            notes: l.notes ? String(l.notes) : null,
          });
          restoredCount++;
        }
      }
    }
    if (Array.isArray(payload.contacts)) {
      for (const c of payload.contacts) {
        if (c.name) {
          await db.insert(contacts).values({
            userId,
            name: String(c.name),
            type: String(c.type || 'both'),
            email: c.email ? String(c.email) : null,
            phone: c.phone ? String(c.phone) : null,
          });
          restoredCount++;
        }
      }
    }

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: 'BACKUP_RESTORED',
      resourceType: 'backup',
      metadata: JSON.stringify({ restoredCount }),
    });

    emitUserEvent(userId, 'data:refresh', { reason: 'backup_restored' });
    return res.json({ success: true, restoredCount });
  } catch (error) {
    console.error('Restore backup error:', error);
    return res.status(500).json({ error: 'Erro ao restaurar backup.' });
  }
});

// ===== SYSTEM VERSIONS =====
analyticsSystemRouter.get('/versions', async (_req, res) => {
  try {
    await ensureGlobalSeeds();
    const versions = await db.select().from(systemVersions).orderBy(desc(systemVersions.publishedAt));
    return res.json({
      currentVersion: versions[0]?.version || '1.0.0',
      versions,
    });
  } catch (error) {
    console.error('Get versions error:', error);
    return res.status(500).json({ error: 'Erro ao consultar versões do sistema.' });
  }
});

// ===== ADMINISTRATION (Protected & Audited — never exposes private user financial records) =====
analyticsSystemRouter.get('/admin/overview', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const allUsers = await db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        emailVerified: users.emailVerified,
        createdAt: users.createdAt,
        fullName: userProfiles.fullName,
        onboardingCompleted: userProfiles.onboardingCompleted,
      })
      .from(users)
      .leftJoin(userProfiles, eq(users.id, userProfiles.userId))
      .orderBy(desc(users.createdAt));

    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50);
    const versions = await db.select().from(systemVersions).orderBy(desc(systemVersions.publishedAt));

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      actorUserId: req.authUser!.id,
      action: 'ADMIN_OVERVIEW_VIEWED',
      resourceType: 'system',
      justification: 'Consulta administrativa de status e usuários sem acesso a dados financeiros privados',
      ipAddress: req.ip || null,
    });

    return res.json({
      status: 'operational',
      totalUsers: allUsers.length,
      users: allUsers,
      versions,
      auditLogs: logs,
    });
  } catch (error) {
    console.error('Admin overview error:', error);
    return res.status(500).json({ error: 'Erro ao carregar painel administrativo.' });
  }
});

analyticsSystemRouter.post('/admin/versions', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const version = String(req.body?.version || '').trim();
    const title = String(req.body?.title || '').trim();
    const releaseNotes = String(req.body?.releaseNotes || '').trim();
    const isMandatory = Boolean(req.body?.isMandatory);

    if (!version || !title || !releaseNotes) {
      return res.status(400).json({ error: 'Informe versão, título e notas de atualização.' });
    }

    const [created] = await db
      .insert(systemVersions)
      .values({
        version,
        title,
        releaseNotes,
        isMandatory,
        publishedByUserId: req.authUser!.id,
      })
      .returning();

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      actorUserId: req.authUser!.id,
      action: 'SYSTEM_VERSION_PUBLISHED',
      resourceType: 'system_version',
      resourceId: String(created.id),
      justification: `Publicação da versão ${version}`,
    });

    broadcastSystemEvent('system:version', { version: created.version, title: created.title });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Publish version error:', error);
    return res.status(500).json({ error: 'Erro ao publicar versão.' });
  }
});

analyticsSystemRouter.post('/admin/users/:id/role', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
  try {
    const targetId = Number(req.params.id);
    const role = req.body?.role === 'admin' ? 'admin' : 'user';
    const justification = String(req.body?.justification || 'Ajuste administrativo de permissão');

    const [updated] = await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, targetId))
      .returning({ id: users.id, email: users.email, role: users.role });

    await db.insert(auditLogs).values({
      userId: targetId,
      actorUserId: req.authUser!.id,
      action: 'USER_ROLE_CHANGED',
      resourceType: 'user',
      resourceId: String(targetId),
      justification,
    });

    return res.json(updated);
  } catch (error) {
    console.error('Update role error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar permissão.' });
  }
});
