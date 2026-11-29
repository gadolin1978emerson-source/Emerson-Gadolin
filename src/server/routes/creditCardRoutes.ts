import { Router } from 'express';
import { and, asc, eq, ne } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from '../../db/index.ts';
import {
  accounts,
  creditCardInstallments,
  creditCardInvoices,
  creditCards,
  notifications,
  transactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  addMonthsToYYYYMM,
  computeInvoiceDates,
  computeInvoiceMonth,
  splitInstallments,
} from '../financeRules.ts';
import { syncBudgetAlertsForUserMonth } from '../budgetAlerts.ts';
import { emitUserEvent } from '../realtime.ts';

export const creditCardRouter = Router();

// GET /api/credit-cards
creditCardRouter.get('/credit-cards', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const cards = await db
      .select()
      .from(creditCards)
      .where(and(eq(creditCards.userId, userId), eq(creditCards.isArchived, false)));

    const invoices = await db
      .select()
      .from(creditCardInvoices)
      .where(eq(creditCardInvoices.userId, userId))
      .orderBy(asc(creditCardInvoices.referenceMonth));

    const installments = await db
      .select()
      .from(creditCardInstallments)
      .where(eq(creditCardInstallments.userId, userId));

    const todayStr = new Date().toISOString().slice(0, 10);
    const currentMonth = todayStr.slice(0, 7);

    const enriched = cards.map((card) => {
      const cardInvoices = invoices.filter((inv) => inv.creditCardId === card.id);
      const cardInstallments = installments.filter((inst) => inst.creditCardId === card.id);

      // Used limit = sum of unpaid installments on open or closed invoices
      const usedLimitCents = cardInstallments
        .filter((inst) => inst.status !== 'paid')
        .reduce((acc, inst) => acc + inst.amountCents, 0);

      const availableLimitCents = Math.max(0, card.limitTotalCents - usedLimitCents);

      // Find current open invoice (closest to currentMonth or first open)
      const openInvoices = cardInvoices.filter((inv) => inv.status === 'open' || inv.status === 'closed');
      const currentInvoice =
        openInvoices.find((inv) => inv.referenceMonth === currentMonth) ||
        openInvoices[0] ||
        null;

      const isClosingDue =
        currentInvoice &&
        currentInvoice.status === 'open' &&
        todayStr >= currentInvoice.closingDate;

      return {
        ...card,
        usedLimitCents,
        availableLimitCents,
        currentInvoice,
        isClosingDue,
        invoices: cardInvoices.map((inv) => ({
          ...inv,
          installments: cardInstallments.filter((i) => i.invoiceId === inv.id),
        })),
      };
    });

    return res.json(enriched);
  } catch (error) {
    console.error('Get credit cards error:', error);
    return res.status(500).json({ error: 'Erro ao carregar cartões de crédito.' });
  }
});

// POST /api/credit-cards
creditCardRouter.post('/credit-cards', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    const issuerBank = String(req.body?.issuerBank || '').trim();
    const limitTotalCents = Math.round(Number(req.body?.limitTotalCents || 0));
    const closingDay = Math.min(Math.max(Number(req.body?.closingDay || 25), 1), 31);
    const dueDay = Math.min(Math.max(Number(req.body?.dueDay || 5), 1), 31);

    if (!name || !issuerBank) {
      return res.status(400).json({ error: 'Informe o nome do cartão e o banco emissor.' });
    }
    if (limitTotalCents <= 0) {
      return res.status(400).json({ error: 'O limite total deve ser maior que zero.' });
    }

    const [card] = await db
      .insert(creditCards)
      .values({
        userId,
        name,
        issuerBank,
        brand: String(req.body?.brand || 'mastercard'),
        limitTotalCents,
        closingDay,
        dueDay,
        paymentAccountId: req.body?.paymentAccountId ? Number(req.body.paymentAccountId) : null,
        color: String(req.body?.color || '#142B35'),
        icon: String(req.body?.icon || 'credit-card'),
      })
      .returning();

    // Ensure current invoice exists
    const currentMonth = computeInvoiceMonth(new Date().toISOString().slice(0, 10), closingDay);
    const { closingDate, dueDate } = computeInvoiceDates(currentMonth, closingDay, dueDay);
    await db.insert(creditCardInvoices).values({
      userId,
      creditCardId: card.id,
      referenceMonth: currentMonth,
      closingDate,
      dueDate,
      status: 'open',
      totalCents: 0,
    });

    emitUserEvent(userId, 'card:created', { cardId: card.id });
    return res.status(201).json(card);
  } catch (error) {
    console.error('Create credit card error:', error);
    return res.status(500).json({ error: 'Erro ao cadastrar cartão de crédito.' });
  }
});

// PATCH /api/credit-cards/:id
creditCardRouter.patch('/credit-cards/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim();
    if (req.body?.issuerBank !== undefined) updates.issuerBank = String(req.body.issuerBank).trim();
    if (req.body?.brand !== undefined) updates.brand = String(req.body.brand);
    if (req.body?.limitTotalCents !== undefined) updates.limitTotalCents = Math.round(Number(req.body.limitTotalCents));
    if (req.body?.closingDay !== undefined) updates.closingDay = Number(req.body.closingDay);
    if (req.body?.dueDay !== undefined) updates.dueDay = Number(req.body.dueDay);
    if (req.body?.paymentAccountId !== undefined) updates.paymentAccountId = req.body.paymentAccountId ? Number(req.body.paymentAccountId) : null;
    if (req.body?.color !== undefined) updates.color = String(req.body.color);

    const [updated] = await db
      .update(creditCards)
      .set(updates)
      .where(and(eq(creditCards.id, id), eq(creditCards.userId, userId)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Cartão não encontrado.' });
    emitUserEvent(userId, 'card:updated', { cardId: id });
    return res.json(updated);
  } catch (error) {
    console.error('Update card error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar cartão.' });
  }
});

// DELETE /api/credit-cards/:id
creditCardRouter.delete('/credit-cards/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(creditCards).where(and(eq(creditCards.id, id), eq(creditCards.userId, userId)));
    emitUserEvent(userId, 'card:deleted', { cardId: id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete card error:', error);
    return res.status(500).json({ error: 'Erro ao excluir cartão.' });
  }
});

// POST /api/credit-cards/:id/purchases (supports single & multi-installment purchases)
creditCardRouter.post('/credit-cards/:id/purchases', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const cardId = Number(req.params.id);
    const description = String(req.body?.description || '').trim();
    const totalAmountCents = Math.round(Number(req.body?.amountCents || 0));
    const totalInstallments = Math.min(Math.max(Number(req.body?.totalInstallments || 1), 1), 48);
    const purchaseDate = String(req.body?.purchaseDate || new Date().toISOString().slice(0, 10));
    const categoryId = req.body?.categoryId ? Number(req.body.categoryId) : null;
    const subcategoryId = req.body?.subcategoryId ? Number(req.body.subcategoryId) : null;
    const costCenterId = req.body?.costCenterId ? Number(req.body.costCenterId) : null;
    const notes = req.body?.notes ? String(req.body.notes) : null;

    if (!description) return res.status(400).json({ error: 'Informe a descrição da compra.' });
    if (totalAmountCents <= 0) return res.status(400).json({ error: 'O valor da compra deve ser maior que zero.' });

    const [card] = await db
      .select()
      .from(creditCards)
      .where(and(eq(creditCards.id, cardId), eq(creditCards.userId, userId)))
      .limit(1);
    if (!card) return res.status(404).json({ error: 'Cartão não encontrado.' });

    // Check available limit
    const unpaidInstallments = await db
      .select()
      .from(creditCardInstallments)
      .where(and(eq(creditCardInstallments.creditCardId, cardId), ne(creditCardInstallments.status, 'paid')));
    const usedCents = unpaidInstallments.reduce((s, i) => s + i.amountCents, 0);
    if (usedCents + totalAmountCents > card.limitTotalCents) {
      return res.status(400).json({
        error: 'Limite disponível insuficiente neste cartão para realizar esta compra.',
      });
    }

    const firstInvoiceMonth = computeInvoiceMonth(purchaseDate, card.closingDay);
    const installmentAmounts = splitInstallments(totalAmountCents, totalInstallments);
    const purchaseGroupId = `cc_${crypto.randomUUID()}`;

    const createdInstallments: (typeof creditCardInstallments.$inferSelect)[] = [];

    await db.transaction(async (tx) => {
      for (let i = 0; i < totalInstallments; i++) {
        const refMonth = addMonthsToYYYYMM(firstInvoiceMonth, i);
        const existingInv = await tx
          .select()
          .from(creditCardInvoices)
          .where(and(eq(creditCardInvoices.creditCardId, cardId), eq(creditCardInvoices.referenceMonth, refMonth)))
          .limit(1);

        let invoice = existingInv[0];
        if (!invoice) {
          const { closingDate, dueDate } = computeInvoiceDates(refMonth, card.closingDay, card.dueDay);
          const [newInv] = await tx
            .insert(creditCardInvoices)
            .values({
              userId,
              creditCardId: cardId,
              referenceMonth: refMonth,
              closingDate,
              dueDate,
              status: 'open',
              totalCents: 0,
            })
            .returning();
          invoice = newInv;
        }

        // If the target invoice was already closed, place it in the next month
        if (invoice.status !== 'open') {
          const nextRefMonth = addMonthsToYYYYMM(refMonth, 1);
          const nextExisting = await tx
            .select()
            .from(creditCardInvoices)
            .where(and(eq(creditCardInvoices.creditCardId, cardId), eq(creditCardInvoices.referenceMonth, nextRefMonth)))
            .limit(1);
          if (nextExisting.length > 0) {
            invoice = nextExisting[0];
          } else {
            const { closingDate, dueDate } = computeInvoiceDates(nextRefMonth, card.closingDay, card.dueDay);
            const [newInv] = await tx
              .insert(creditCardInvoices)
              .values({
                userId,
                creditCardId: cardId,
                referenceMonth: nextRefMonth,
                closingDate,
                dueDate,
                status: 'open',
                totalCents: 0,
              })
              .returning();
            invoice = newInv;
          }
        }

        const partCents = installmentAmounts[i];
        const [inst] = await tx
          .insert(creditCardInstallments)
          .values({
            userId,
            creditCardId: cardId,
            invoiceId: invoice.id,
            purchaseGroupId,
            description:
              totalInstallments > 1 ? `${description} (${i + 1}/${totalInstallments})` : description,
            installmentNumber: i + 1,
            totalInstallments,
            amountCents: partCents,
            purchaseDate,
            categoryId,
            subcategoryId,
            costCenterId,
            notes,
            status: 'pending',
          })
          .returning();

        await tx
          .update(creditCardInvoices)
          .set({ totalCents: invoice.totalCents + partCents })
          .where(eq(creditCardInvoices.id, invoice.id));

        createdInstallments.push(inst);
      }
    });

    await syncBudgetAlertsForUserMonth(userId, purchaseDate.slice(0, 7));
    emitUserEvent(userId, 'card:purchase', { cardId });
    return res.status(201).json(createdInstallments);
  } catch (error) {
    console.error('Create card purchase error:', error);
    return res.status(500).json({ error: 'Erro ao registrar compra no cartão.' });
  }
});

// POST /api/credit-cards/invoices/:invoiceId/close ("Fechar Cartão?")
creditCardRouter.post('/credit-cards/invoices/:invoiceId/close', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const invoiceId = Number(req.params.invoiceId);

    const [invoice] = await db
      .select()
      .from(creditCardInvoices)
      .where(and(eq(creditCardInvoices.id, invoiceId), eq(creditCardInvoices.userId, userId)))
      .limit(1);

    if (!invoice) return res.status(404).json({ error: 'Fatura não encontrada.' });
    if (invoice.status === 'paid') {
      return res.status(400).json({ error: 'Esta fatura já foi paga.' });
    }

    const [card] = await db
      .select()
      .from(creditCards)
      .where(eq(creditCards.id, invoice.creditCardId))
      .limit(1);

    const [updated] = await db
      .update(creditCardInvoices)
      .set({ status: 'closed', closedAt: new Date() })
      .where(eq(creditCardInvoices.id, invoiceId))
      .returning();

    await db
      .update(creditCardInstallments)
      .set({ status: 'billed' })
      .where(eq(creditCardInstallments.invoiceId, invoiceId));

    // Ensure next month's open invoice is ready
    const nextMonth = addMonthsToYYYYMM(invoice.referenceMonth, 1);
    const existingNext = await db
      .select()
      .from(creditCardInvoices)
      .where(and(eq(creditCardInvoices.creditCardId, invoice.creditCardId), eq(creditCardInvoices.referenceMonth, nextMonth)))
      .limit(1);

    if (existingNext.length === 0 && card) {
      const { closingDate, dueDate } = computeInvoiceDates(nextMonth, card.closingDay, card.dueDay);
      await db.insert(creditCardInvoices).values({
        userId,
        creditCardId: card.id,
        referenceMonth: nextMonth,
        closingDate,
        dueDate,
        status: 'open',
        totalCents: 0,
      });
    }

    await db.insert(notifications).values({
      userId,
      type: 'invoice',
      title: `Fatura fechada: ${card?.name || 'Cartão'}`,
      message: `A fatura ${invoice.referenceMonth} foi fechada com vencimento em ${invoice.dueDate}.`,
      referenceType: 'invoice',
      referenceId: invoiceId,
    });

    emitUserEvent(userId, 'invoice:closed', { invoiceId });
    return res.json(updated);
  } catch (error) {
    console.error('Close invoice error:', error);
    return res.status(500).json({ error: 'Erro ao fechar fatura.' });
  }
});

// POST /api/credit-cards/invoices/:invoiceId/pay
// Creates a SINGLE 'invoice_payment' transaction on the bank account (never double-counts individual purchases!)
creditCardRouter.post('/credit-cards/invoices/:invoiceId/pay', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const invoiceId = Number(req.params.invoiceId);
    const paymentDate = String(req.body?.paymentDate || new Date().toISOString().slice(0, 10));

    const [invoice] = await db
      .select()
      .from(creditCardInvoices)
      .where(and(eq(creditCardInvoices.id, invoiceId), eq(creditCardInvoices.userId, userId)))
      .limit(1);
    if (!invoice) return res.status(404).json({ error: 'Fatura não encontrada.' });
    if (invoice.status === 'paid') {
      return res.status(400).json({ error: 'Esta fatura já está quitada.' });
    }

    const [card] = await db
      .select()
      .from(creditCards)
      .where(eq(creditCards.id, invoice.creditCardId))
      .limit(1);

    const accountId = Number(req.body?.accountId || card?.paymentAccountId);
    if (!accountId) {
      return res.status(400).json({ error: 'Selecione a conta bancária para pagamento da fatura.' });
    }

    const [account] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);
    if (!account) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

    const remainingCents = Math.max(0, invoice.totalCents - invoice.paidCents);
    if (remainingCents <= 0) {
      await db
        .update(creditCardInvoices)
        .set({ status: 'paid', paidAt: new Date() })
        .where(eq(creditCardInvoices.id, invoiceId));
      await db
        .update(creditCardInstallments)
        .set({ status: 'paid' })
        .where(eq(creditCardInstallments.invoiceId, invoiceId));
      emitUserEvent(userId, 'invoice:paid', { invoiceId });
      return res.json({ success: true });
    }

    const result = await db.transaction(async (tx) => {
      const [bankTx] = await tx
        .insert(transactions)
        .values({
          userId,
          type: 'invoice_payment',
          description: `Pagamento Fatura ${card?.name || 'Cartão'} (${invoice.referenceMonth})`,
          amountCents: remainingCents,
          competenceDate: paymentDate,
          dueDate: invoice.dueDate,
          settlementDate: paymentDate,
          isSettled: true,
          accountId,
          notes: `Quitação integral da fatura ${invoice.referenceMonth}`,
        })
        .returning();

      const [updatedInv] = await tx
        .update(creditCardInvoices)
        .set({
          status: 'paid',
          paidCents: invoice.totalCents,
          paidAt: new Date(),
          paymentTransactionId: bankTx.id,
        })
        .where(eq(creditCardInvoices.id, invoiceId))
        .returning();

      await tx
        .update(creditCardInstallments)
        .set({ status: 'paid' })
        .where(eq(creditCardInstallments.invoiceId, invoiceId));

      return { invoice: updatedInv, transaction: bankTx };
    });

    emitUserEvent(userId, 'invoice:paid', { invoiceId });
    return res.json(result);
  } catch (error) {
    console.error('Pay invoice error:', error);
    return res.status(500).json({ error: 'Erro ao pagar fatura.' });
  }
});
