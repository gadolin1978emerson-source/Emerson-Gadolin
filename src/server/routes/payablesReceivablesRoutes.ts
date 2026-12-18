import { Router } from 'express';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  accounts,
  accountsPayable,
  accountsReceivable,
  creditCardInstallments,
  creditCardInvoices,
  creditCards,
  financialSettings,
  transactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  buildOverdueAccountsOverview,
  buildUnifiedPayablesOverview,
  buildUnifiedReceivablesOverview,
  computeNextDailyDocumentNumber,
} from '../financeRules.ts';
import { syncBudgetAlertsForUserMonth } from '../budgetAlerts.ts';
import { emitUserEvent } from '../realtime.ts';

export const payablesReceivablesRouter = Router();

// ===== ACCOUNTS PAYABLE =====
payablesReceivablesRouter.get('/payables', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const today = new Date().toISOString().slice(0, 10);
    const list = await db
      .select()
      .from(accountsPayable)
      .where(eq(accountsPayable.userId, userId))
      .orderBy(asc(accountsPayable.dueDate));

    // Automatically reflect overdue status for unpaid past-due items
    const enriched = list.map((item) => {
      if ((item.status === 'pending' || item.status === 'scheduled' || item.status === 'partial') && item.dueDate < today) {
        return { ...item, status: 'overdue' };
      }
      return item;
    });
    return res.json(enriched);
  } catch (error) {
    console.error('List payables error:', error);
    return res.status(500).json({ error: 'Erro ao carregar contas a pagar.' });
  }
});

// GET /api/payables/overview — Unified sum of all open payables (bills + pending expenses + open card invoices)
// Applies the configured rule: only items due in the current month when payablesCurrentMonthOnly is active.
payablesReceivablesRouter.get('/payables/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const today = new Date().toISOString().slice(0, 10);
    const currentMonth = today.slice(0, 7);

    const [payablesList, txsList, invoicesList, cardsList, settingsList] = await Promise.all([
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)).orderBy(asc(accountsPayable.dueDate)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(creditCardInvoices).where(eq(creditCardInvoices.userId, userId)),
      db.select().from(creditCards).where(eq(creditCards.userId, userId)),
      db.select().from(financialSettings).where(eq(financialSettings.userId, userId)).limit(1),
    ]);

    const currentMonthOnly =
      req.query.scope === 'all'
        ? false
        : req.query.scope === 'current_month'
        ? true
        : settingsList[0]?.payablesCurrentMonthOnly ?? true;

    const overview = buildUnifiedPayablesOverview({
      currentMonth,
      today,
      currentMonthOnly,
      payables: payablesList,
      expenseTransactions: txsList,
      invoices: invoicesList,
      cards: cardsList,
    });

    return res.json({
      ...overview,
      savedRuleCurrentMonthOnly: settingsList[0]?.payablesCurrentMonthOnly ?? true,
    });
  } catch (error) {
    console.error('Payables overview error:', error);
    return res.status(500).json({ error: 'Erro ao carregar resumo geral de contas a pagar.' });
  }
});

// PATCH /api/payables/rule — Persist the "current month only" rule for all payable items
payablesReceivablesRouter.patch('/payables/rule', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const currentMonthOnly =
      req.body?.currentMonthOnly !== undefined ? Boolean(req.body.currentMonthOnly) : true;

    const existing = await db
      .select({ id: financialSettings.id })
      .from(financialSettings)
      .where(eq(financialSettings.userId, userId))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(financialSettings)
        .set({ payablesCurrentMonthOnly: currentMonthOnly, updatedAt: new Date() })
        .where(eq(financialSettings.userId, userId));
    } else {
      await db.insert(financialSettings).values({
        userId,
        payablesCurrentMonthOnly: currentMonthOnly,
      });
    }

    emitUserEvent(userId, 'payable:updated', { currentMonthOnly });
    return res.json({ currentMonthOnly });
  } catch (error) {
    console.error('Update payables rule error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar regra de contas a pagar.' });
  }
});

payablesReceivablesRouter.post('/payables', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const description = String(req.body?.description || '').trim();
    const amountCents = Math.round(Number(req.body?.amountCents || 0));
    const dueDate = String(req.body?.dueDate || new Date().toISOString().slice(0, 10));

    if (!description || amountCents <= 0) {
      return res.status(400).json({ error: 'Informe a descrição e o valor maior que zero.' });
    }

    const [created] = await db
      .insert(accountsPayable)
      .values({
        userId,
        description,
        supplierId: req.body?.supplierId ? Number(req.body.supplierId) : null,
        amountCents,
        paidAmountCents: 0,
        dueDate,
        accountId: req.body?.accountId ? Number(req.body.accountId) : null,
        categoryId: req.body?.categoryId ? Number(req.body.categoryId) : null,
        subcategoryId: req.body?.subcategoryId ? Number(req.body.subcategoryId) : null,
        costCenterId: req.body?.costCenterId ? Number(req.body.costCenterId) : null,
        status: String(req.body?.status || 'pending'),
        recurrence: String(req.body?.recurrence || 'none'),
        notes: req.body?.notes ? String(req.body.notes) : null,
      })
      .returning();

    emitUserEvent(userId, 'payable:created', { id: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create payable error:', error);
    return res.status(500).json({ error: 'Erro ao cadastrar conta a pagar.' });
  }
});

payablesReceivablesRouter.patch('/payables/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.amountCents !== undefined) updates.amountCents = Math.round(Number(req.body.amountCents));
    if (req.body?.dueDate !== undefined) updates.dueDate = String(req.body.dueDate);
    if (req.body?.status !== undefined) updates.status = String(req.body.status);
    if (req.body?.accountId !== undefined) updates.accountId = req.body.accountId ? Number(req.body.accountId) : null;
    if (req.body?.categoryId !== undefined) updates.categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    if (req.body?.subcategoryId !== undefined) updates.subcategoryId = req.body.subcategoryId ? Number(req.body.subcategoryId) : null;
    if (req.body?.supplierId !== undefined) updates.supplierId = req.body.supplierId ? Number(req.body.supplierId) : null;
    if (req.body?.costCenterId !== undefined) updates.costCenterId = req.body.costCenterId ? Number(req.body.costCenterId) : null;
    if (req.body?.notes !== undefined) updates.notes = req.body.notes ? String(req.body.notes) : null;

    const [updated] = await db
      .update(accountsPayable)
      .set(updates)
      .where(and(eq(accountsPayable.id, id), eq(accountsPayable.userId, userId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Conta a pagar não encontrada.' });
    emitUserEvent(userId, 'payable:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update payable error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar conta a pagar.' });
  }
});

// POST /api/payables/:id/pay (supports partial or full payment)
payablesReceivablesRouter.post('/payables/:id/pay', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);

    const [payable] = await db
      .select()
      .from(accountsPayable)
      .where(and(eq(accountsPayable.id, id), eq(accountsPayable.userId, userId)))
      .limit(1);
    if (!payable) return res.status(404).json({ error: 'Conta a pagar não encontrada.' });

    const remaining = Math.max(0, payable.amountCents - payable.paidAmountCents);
    const payAmountCents = req.body?.amountCents ? Math.round(Number(req.body.amountCents)) : remaining;
    const accountId = Number(req.body?.accountId || payable.accountId);
    const paymentDate = String(req.body?.paymentDate || new Date().toISOString().slice(0, 10));

    if (payAmountCents <= 0 || payAmountCents > remaining) {
      return res.status(400).json({ error: 'Valor de pagamento inválido para o saldo restante.' });
    }
    if (!accountId) {
      return res.status(400).json({ error: 'Selecione uma conta bancária para registrar o pagamento.' });
    }

    const [acc] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);
    if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

    const newPaidTotal = payable.paidAmountCents + payAmountCents;
    const newStatus = newPaidTotal >= payable.amountCents ? 'paid' : 'partial';

    const result = await db.transaction(async (tx) => {
      const [ledgerTx] = await tx
        .insert(transactions)
        .values({
          userId,
          type: 'expense',
          description:
            newStatus === 'partial'
              ? `Pagamento parcial: ${payable.description}`
              : payable.description,
          amountCents: payAmountCents,
          competenceDate: paymentDate,
          dueDate: payable.dueDate,
          settlementDate: paymentDate,
          isSettled: true,
          accountId,
          categoryId: payable.categoryId,
          subcategoryId: payable.subcategoryId,
          costCenterId: payable.costCenterId,
          contactId: payable.supplierId,
          notes: payable.notes,
        })
        .returning();

      const [updated] = await tx
        .update(accountsPayable)
        .set({
          paidAmountCents: newPaidTotal,
          paymentDate,
          accountId,
          status: newStatus,
        })
        .where(eq(accountsPayable.id, id))
        .returning();

      return { payable: updated, transaction: ledgerTx };
    });

    emitUserEvent(userId, 'payable:paid', { id });
    return res.json(result);
  } catch (error) {
    console.error('Pay payable error:', error);
    return res.status(500).json({ error: 'Erro ao registrar pagamento.' });
  }
});

payablesReceivablesRouter.delete('/payables/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(accountsPayable).where(and(eq(accountsPayable.id, id), eq(accountsPayable.userId, userId)));
    emitUserEvent(userId, 'payable:deleted', { id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete payable error:', error);
    return res.status(500).json({ error: 'Erro ao excluir conta a pagar.' });
  }
});

// ===== ACCOUNTS RECEIVABLE =====
payablesReceivablesRouter.get('/receivables', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const today = new Date().toISOString().slice(0, 10);
    const list = await db
      .select()
      .from(accountsReceivable)
      .where(eq(accountsReceivable.userId, userId))
      .orderBy(asc(accountsReceivable.expectedDate));

    const enriched = list.map((item) => {
      if ((item.status === 'pending' || item.status === 'scheduled' || item.status === 'partial') && item.expectedDate < today) {
        return { ...item, status: 'overdue' };
      }
      return item;
    });
    return res.json(enriched);
  } catch (error) {
    console.error('List receivables error:', error);
    return res.status(500).json({ error: 'Erro ao carregar contas a receber.' });
  }
});

// GET /api/receivables/overview — Unified sum of all registered receivables + pending income,
// daily overdue calculation against today's base date, and default current/base month rule.
payablesReceivablesRouter.get('/receivables/overview', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const today = new Date().toISOString().slice(0, 10);
    const currentMonth = today.slice(0, 7);
    const baseMonth = typeof req.query.baseMonth === 'string' && /^\d{4}-\d{2}$/.test(req.query.baseMonth)
      ? req.query.baseMonth
      : currentMonth;
    const specificDate =
      typeof req.query.specificDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.specificDate)
        ? req.query.specificDate
        : null;

    const [receivablesList, txsList, settingsList] = await Promise.all([
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)).orderBy(asc(accountsReceivable.expectedDate)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(financialSettings).where(eq(financialSettings.userId, userId)).limit(1),
    ]);

    const currentMonthOnly =
      req.query.scope === 'all'
        ? false
        : req.query.scope === 'current_month'
        ? true
        : settingsList[0]?.receivablesCurrentMonthOnly ?? true;

    const overview = buildUnifiedReceivablesOverview({
      currentMonth,
      baseMonth,
      today,
      specificDate,
      currentMonthOnly,
      receivables: receivablesList,
      incomeTransactions: txsList,
    });

    return res.json({
      ...overview,
      savedRuleCurrentMonthOnly: settingsList[0]?.receivablesCurrentMonthOnly ?? true,
    });
  } catch (error) {
    console.error('Receivables overview error:', error);
    return res.status(500).json({ error: 'Erro ao carregar resumo geral de contas a receber.' });
  }
});

// PATCH /api/receivables/rule — Persist the "current/base month only" rule for Contas a Receber
payablesReceivablesRouter.patch('/receivables/rule', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const currentMonthOnly =
      req.body?.currentMonthOnly !== undefined ? Boolean(req.body.currentMonthOnly) : true;

    const existing = await db
      .select({ id: financialSettings.id })
      .from(financialSettings)
      .where(eq(financialSettings.userId, userId))
      .limit(1);

    if (existing.length > 0) {
      await db
        .update(financialSettings)
        .set({ receivablesCurrentMonthOnly: currentMonthOnly, updatedAt: new Date() })
        .where(eq(financialSettings.userId, userId));
    } else {
      await db.insert(financialSettings).values({
        userId,
        receivablesCurrentMonthOnly: currentMonthOnly,
      });
    }

    emitUserEvent(userId, 'receivable:updated', { currentMonthOnly });
    return res.json({ currentMonthOnly });
  } catch (error) {
    console.error('Update receivables rule error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar regra de contas a receber.' });
  }
});

payablesReceivablesRouter.post('/receivables', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const description = String(req.body?.description || '').trim();
    const amountCents = Math.round(Number(req.body?.amountCents || 0));
    const expectedDate = String(req.body?.expectedDate || new Date().toISOString().slice(0, 10));

    if (!description || amountCents <= 0) {
      return res.status(400).json({ error: 'Informe a descrição e o valor maior que zero.' });
    }

    const [created] = await db
      .insert(accountsReceivable)
      .values({
        userId,
        description,
        clientId: req.body?.clientId ? Number(req.body.clientId) : null,
        amountCents,
        receivedAmountCents: 0,
        expectedDate,
        accountId: req.body?.accountId ? Number(req.body.accountId) : null,
        categoryId: req.body?.categoryId ? Number(req.body.categoryId) : null,
        subcategoryId: req.body?.subcategoryId ? Number(req.body.subcategoryId) : null,
        costCenterId: req.body?.costCenterId ? Number(req.body.costCenterId) : null,
        status: String(req.body?.status || 'pending'),
        recurrence: String(req.body?.recurrence || 'none'),
        notes: req.body?.notes ? String(req.body.notes) : null,
      })
      .returning();

    emitUserEvent(userId, 'receivable:created', { id: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create receivable error:', error);
    return res.status(500).json({ error: 'Erro ao cadastrar conta a receber.' });
  }
});

payablesReceivablesRouter.patch('/receivables/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.amountCents !== undefined) updates.amountCents = Math.round(Number(req.body.amountCents));
    if (req.body?.expectedDate !== undefined) updates.expectedDate = String(req.body.expectedDate);
    if (req.body?.status !== undefined) updates.status = String(req.body.status);
    if (req.body?.accountId !== undefined) updates.accountId = req.body.accountId ? Number(req.body.accountId) : null;
    if (req.body?.categoryId !== undefined) updates.categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    if (req.body?.subcategoryId !== undefined) updates.subcategoryId = req.body.subcategoryId ? Number(req.body.subcategoryId) : null;
    if (req.body?.clientId !== undefined) updates.clientId = req.body.clientId ? Number(req.body.clientId) : null;
    if (req.body?.costCenterId !== undefined) updates.costCenterId = req.body.costCenterId ? Number(req.body.costCenterId) : null;
    if (req.body?.notes !== undefined) updates.notes = req.body.notes ? String(req.body.notes) : null;

    const [updated] = await db
      .update(accountsReceivable)
      .set(updates)
      .where(and(eq(accountsReceivable.id, id), eq(accountsReceivable.userId, userId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Conta a receber não encontrada.' });
    emitUserEvent(userId, 'receivable:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update receivable error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar conta a receber.' });
  }
});

// POST /api/receivables/:id/receive (supports partial or full receipt)
payablesReceivablesRouter.post('/receivables/:id/receive', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);

    const [receivable] = await db
      .select()
      .from(accountsReceivable)
      .where(and(eq(accountsReceivable.id, id), eq(accountsReceivable.userId, userId)))
      .limit(1);
    if (!receivable) return res.status(404).json({ error: 'Conta a receber não encontrada.' });

    const remaining = Math.max(0, receivable.amountCents - receivable.receivedAmountCents);
    const receiveAmountCents = req.body?.amountCents ? Math.round(Number(req.body.amountCents)) : remaining;
    const accountId = Number(req.body?.accountId || receivable.accountId);
    const receivedDate = String(req.body?.receivedDate || new Date().toISOString().slice(0, 10));

    if (receiveAmountCents <= 0 || receiveAmountCents > remaining) {
      return res.status(400).json({ error: 'Valor de recebimento inválido para o saldo restante.' });
    }
    if (!accountId) {
      return res.status(400).json({ error: 'Selecione uma conta bancária para registrar o recebimento.' });
    }

    const [acc] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);
    if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

    const newReceivedTotal = receivable.receivedAmountCents + receiveAmountCents;
    const newStatus = newReceivedTotal >= receivable.amountCents ? 'received' : 'partial';

    const result = await db.transaction(async (tx) => {
      const [ledgerTx] = await tx
        .insert(transactions)
        .values({
          userId,
          type: 'income',
          description:
            newStatus === 'partial'
              ? `Recebimento parcial: ${receivable.description}`
              : receivable.description,
          amountCents: receiveAmountCents,
          competenceDate: receivedDate,
          dueDate: receivable.expectedDate,
          settlementDate: receivedDate,
          isSettled: true,
          accountId,
          categoryId: receivable.categoryId,
          subcategoryId: receivable.subcategoryId,
          costCenterId: receivable.costCenterId,
          contactId: receivable.clientId,
          notes: receivable.notes,
        })
        .returning();

      const [updated] = await tx
        .update(accountsReceivable)
        .set({
          receivedAmountCents: newReceivedTotal,
          receivedDate,
          accountId,
          status: newStatus,
        })
        .where(eq(accountsReceivable.id, id))
        .returning();

      return { receivable: updated, transaction: ledgerTx };
    });

    emitUserEvent(userId, 'receivable:received', { id });
    return res.json(result);
  } catch (error) {
    console.error('Receive receivable error:', error);
    return res.status(500).json({ error: 'Erro ao registrar recebimento.' });
  }
});

payablesReceivablesRouter.delete('/receivables/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(accountsReceivable).where(and(eq(accountsReceivable.id, id), eq(accountsReceivable.userId, userId)));
    emitUserEvent(userId, 'receivable:deleted', { id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete receivable error:', error);
    return res.status(500).json({ error: 'Erro ao excluir conta a receber.' });
  }
});

// ===== CONTAS VENCIDAS (UNIFIED OVERDUE BILLS & PAYMENTS) =====
payablesReceivablesRouter.get('/overdue-bills', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const rawToday = typeof req.query.today === 'string' ? req.query.today.trim() : '';
    const today = /^\d{4}-\d{2}-\d{2}$/.test(rawToday) ? rawToday : new Date().toISOString().slice(0, 10);

    const [userAccounts, userCards, payablesList, receivablesList, txsList, invoicesList] = await Promise.all([
      db.select().from(accounts).where(eq(accounts.userId, userId)),
      db.select().from(creditCards).where(eq(creditCards.userId, userId)),
      db.select().from(accountsPayable).where(eq(accountsPayable.userId, userId)).orderBy(asc(accountsPayable.dueDate)),
      db.select().from(accountsReceivable).where(eq(accountsReceivable.userId, userId)).orderBy(asc(accountsReceivable.expectedDate)),
      db.select().from(transactions).where(eq(transactions.userId, userId)),
      db.select().from(creditCardInvoices).where(eq(creditCardInvoices.userId, userId)),
    ]);

    const overview = buildOverdueAccountsOverview({
      today,
      accounts: userAccounts,
      creditCards: userCards,
      payables: payablesList,
      receivables: receivablesList,
      transactions: txsList,
      invoices: invoicesList,
    });

    return res.json(overview);
  } catch (error) {
    console.error('Overdue bills overview error:', error);
    return res.status(500).json({ error: 'Erro ao carregar contas vencidas.' });
  }
});

payablesReceivablesRouter.post('/overdue-bills/pay', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const source = String(req.body?.source || '').trim();
    const id = Number(req.body?.id);
    const rawDate = typeof req.body?.paymentDate === 'string' ? req.body.paymentDate.trim() : '';
    const paymentDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);
    const paymentMethodId = req.body?.paymentMethodId ? Number(req.body.paymentMethodId) : null;
    const customNotes = req.body?.notes !== undefined && req.body?.notes !== null ? String(req.body.notes).trim() : null;

    if (!id || !['payable', 'receivable', 'transaction', 'invoice'].includes(source)) {
      return res.status(400).json({ error: 'Origem ou identificador inválido para baixa.' });
    }

    const resolveNextDoc = async () => {
      const manualDoc = req.body?.documentNumber ? String(req.body.documentNumber).trim() : '';
      if (manualDoc) return manualDoc;
      const existingDocs = await db
        .select({ documentNumber: transactions.documentNumber })
        .from(transactions)
        .where(and(eq(transactions.userId, userId), isNotNull(transactions.documentNumber)));
      return computeNextDailyDocumentNumber(
        existingDocs.map((d) => d.documentNumber),
        paymentDate
      ).documentNumber;
    };

    const verifyAccount = async (targetAccountId: number) => {
      const [acc] = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, targetAccountId), eq(accounts.userId, userId)))
        .limit(1);
      return acc || null;
    };

    if (source === 'payable') {
      const [payable] = await db
        .select()
        .from(accountsPayable)
        .where(and(eq(accountsPayable.id, id), eq(accountsPayable.userId, userId)))
        .limit(1);
      if (!payable) return res.status(404).json({ error: 'Conta a pagar não encontrada.' });

      const remaining = Math.max(0, payable.amountCents - payable.paidAmountCents);
      const payAmountCents = req.body?.amountCents ? Math.round(Number(req.body.amountCents)) : remaining;
      const accountId = Number(req.body?.accountId || payable.accountId);
      if (payAmountCents <= 0 || payAmountCents > remaining) {
        return res.status(400).json({ error: 'Valor de pagamento inválido para o saldo restante.' });
      }
      if (!accountId) return res.status(400).json({ error: 'Selecione uma conta bancária para pagamento.' });
      const acc = await verifyAccount(accountId);
      if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

      const docNumber = await resolveNextDoc();
      const newPaidTotal = payable.paidAmountCents + payAmountCents;
      const newStatus = newPaidTotal >= payable.amountCents ? 'paid' : 'partial';

      const result = await db.transaction(async (tx) => {
        const [ledgerTx] = await tx
          .insert(transactions)
          .values({
            userId,
            type: 'expense',
            description:
              newStatus === 'partial'
                ? `Pagamento parcial: ${payable.description}`
                : payable.description,
            amountCents: payAmountCents,
            competenceDate: paymentDate,
            dueDate: payable.dueDate,
            settlementDate: paymentDate,
            isSettled: true,
            accountId,
            categoryId: payable.categoryId,
            subcategoryId: payable.subcategoryId,
            costCenterId: payable.costCenterId,
            contactId: payable.supplierId,
            paymentMethodId,
            documentNumber: docNumber,
            settlementSource: 'overdue_hub',
            notes: customNotes ?? payable.notes,
          })
          .returning();

        const [updated] = await tx
          .update(accountsPayable)
          .set({
            paidAmountCents: newPaidTotal,
            paymentDate,
            accountId,
            status: newStatus,
          })
          .where(eq(accountsPayable.id, id))
          .returning();

        return { payable: updated, transaction: ledgerTx };
      });

      await syncBudgetAlertsForUserMonth(userId, paymentDate.slice(0, 7));
      emitUserEvent(userId, 'payable:paid', { id, source: 'overdue_hub' });
      emitUserEvent(userId, 'transaction:created', { id: result.transaction.id, source: 'overdue_hub' });
      return res.json(result);
    }

    if (source === 'receivable') {
      const [receivable] = await db
        .select()
        .from(accountsReceivable)
        .where(and(eq(accountsReceivable.id, id), eq(accountsReceivable.userId, userId)))
        .limit(1);
      if (!receivable) return res.status(404).json({ error: 'Conta a receber não encontrada.' });

      const remaining = Math.max(0, receivable.amountCents - receivable.receivedAmountCents);
      const receiveAmountCents = req.body?.amountCents ? Math.round(Number(req.body.amountCents)) : remaining;
      const accountId = Number(req.body?.accountId || receivable.accountId);
      if (receiveAmountCents <= 0 || receiveAmountCents > remaining) {
        return res.status(400).json({ error: 'Valor de recebimento inválido para o saldo restante.' });
      }
      if (!accountId) return res.status(400).json({ error: 'Selecione uma conta bancária para recebimento.' });
      const acc = await verifyAccount(accountId);
      if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

      const docNumber = await resolveNextDoc();
      const newReceivedTotal = receivable.receivedAmountCents + receiveAmountCents;
      const newStatus = newReceivedTotal >= receivable.amountCents ? 'received' : 'partial';

      const result = await db.transaction(async (tx) => {
        const [ledgerTx] = await tx
          .insert(transactions)
          .values({
            userId,
            type: 'income',
            description:
              newStatus === 'partial'
                ? `Recebimento parcial: ${receivable.description}`
                : receivable.description,
            amountCents: receiveAmountCents,
            competenceDate: paymentDate,
            dueDate: receivable.expectedDate,
            settlementDate: paymentDate,
            isSettled: true,
            accountId,
            categoryId: receivable.categoryId,
            subcategoryId: receivable.subcategoryId,
            costCenterId: receivable.costCenterId,
            contactId: receivable.clientId,
            paymentMethodId,
            documentNumber: docNumber,
            settlementSource: 'overdue_hub',
            notes: customNotes ?? receivable.notes,
          })
          .returning();

        const [updated] = await tx
          .update(accountsReceivable)
          .set({
            receivedAmountCents: newReceivedTotal,
            receivedDate: paymentDate,
            accountId,
            status: newStatus,
          })
          .where(eq(accountsReceivable.id, id))
          .returning();

        return { receivable: updated, transaction: ledgerTx };
      });

      emitUserEvent(userId, 'receivable:received', { id, source: 'overdue_hub' });
      emitUserEvent(userId, 'transaction:created', { id: result.transaction.id, source: 'overdue_hub' });
      return res.json(result);
    }

    if (source === 'transaction') {
      const [existingTx] = await db
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
        .limit(1);
      if (!existingTx) return res.status(404).json({ error: 'Lançamento não encontrado.' });

      const accountId = Number(req.body?.accountId || existingTx.accountId);
      const acc = await verifyAccount(accountId);
      if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

      const amountCents = req.body?.amountCents
        ? Math.round(Number(req.body.amountCents))
        : existingTx.amountCents;
      if (amountCents <= 0) {
        return res.status(400).json({ error: 'O valor do pagamento deve ser maior que zero.' });
      }

      const [updatedTx] = await db
        .update(transactions)
        .set({
          amountCents,
          accountId,
          isSettled: true,
          settlementDate: paymentDate,
          paymentMethodId: paymentMethodId ?? existingTx.paymentMethodId,
          notes: customNotes !== null ? customNotes : existingTx.notes,
          settlementSource: 'overdue_hub',
          updatedAt: new Date(),
        })
        .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
        .returning();

      if (updatedTx.type === 'expense') {
        await syncBudgetAlertsForUserMonth(userId, updatedTx.competenceDate.slice(0, 7));
      }

      emitUserEvent(userId, 'transaction:updated', { transactionId: id, source: 'overdue_hub' });
      return res.json({ transaction: updatedTx });
    }

    // source === 'invoice'
    const [invoice] = await db
      .select()
      .from(creditCardInvoices)
      .where(and(eq(creditCardInvoices.id, id), eq(creditCardInvoices.userId, userId)))
      .limit(1);
    if (!invoice) return res.status(404).json({ error: 'Fatura não encontrada.' });
    if (invoice.status === 'paid') return res.status(400).json({ error: 'Esta fatura já está quitada.' });

    const [card] = await db
      .select()
      .from(creditCards)
      .where(eq(creditCards.id, invoice.creditCardId))
      .limit(1);

    const accountId = Number(req.body?.accountId || card?.paymentAccountId);
    if (!accountId) return res.status(400).json({ error: 'Selecione uma conta bancária para pagar a fatura.' });
    const acc = await verifyAccount(accountId);
    if (!acc) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

    const remainingCents = Math.max(0, invoice.totalCents - invoice.paidCents);
    const payAmountCents = req.body?.amountCents ? Math.round(Number(req.body.amountCents)) : remainingCents;
    if (payAmountCents <= 0 || payAmountCents > remainingCents) {
      return res.status(400).json({ error: 'Valor inválido para o saldo restante da fatura.' });
    }

    const docNumber = await resolveNextDoc();
    const newPaidCents = invoice.paidCents + payAmountCents;
    const isFull = newPaidCents >= invoice.totalCents;

    const result = await db.transaction(async (tx) => {
      const [bankTx] = await tx
        .insert(transactions)
        .values({
          userId,
          type: 'invoice_payment',
          description: isFull
            ? `Pagamento Fatura ${card?.name || 'Cartão'} (${invoice.referenceMonth})`
            : `Pagamento Parcial Fatura ${card?.name || 'Cartão'} (${invoice.referenceMonth})`,
          amountCents: payAmountCents,
          competenceDate: paymentDate,
          dueDate: invoice.dueDate,
          settlementDate: paymentDate,
          isSettled: true,
          accountId,
          paymentMethodId,
          documentNumber: docNumber,
          settlementSource: 'overdue_hub',
          notes: customNotes || `Quitação via Contas Vencidas (${invoice.referenceMonth})`,
        })
        .returning();

      const [updatedInv] = await tx
        .update(creditCardInvoices)
        .set({
          status: isFull ? 'paid' : 'overdue',
          paidCents: newPaidCents,
          paidAt: isFull ? new Date() : invoice.paidAt,
          paymentTransactionId: bankTx.id,
        })
        .where(eq(creditCardInvoices.id, id))
        .returning();

      if (isFull) {
        await tx
          .update(creditCardInstallments)
          .set({ status: 'paid' })
          .where(eq(creditCardInstallments.invoiceId, id));
      }

      return { invoice: updatedInv, transaction: bankTx };
    });

    emitUserEvent(userId, 'invoice:paid', { invoiceId: id, source: 'overdue_hub' });
    emitUserEvent(userId, 'transaction:created', { id: result.transaction.id, source: 'overdue_hub' });
    return res.json(result);
  } catch (error) {
    console.error('Pay overdue bill error:', error);
    return res.status(500).json({ error: 'Erro ao registrar pagamento da conta vencida.' });
  }
});
