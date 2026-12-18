import { Router } from 'express';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from '../../db/index.ts';
import {
  accounts,
  categories,
  costCenters,
  creditCardAttachments,
  creditCardInstallments,
  creditCardInvoices,
  creditCards,
  notifications,
  subcategories,
  transactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  addMonthsToYYYYMM,
  computeInvoiceDates,
  computeInvoiceMonth,
  planCardInstallmentDeletions,
  planCardInstallmentUpdates,
  splitInstallments,
  type InstallmentEditScope,
} from '../financeRules.ts';
import { syncBudgetAlertsForUserMonth } from '../budgetAlerts.ts';
import { emitUserEvent } from '../realtime.ts';

export const creditCardRouter = Router();

const ALLOWED_CARD_ATT_EXT = /\.(pdf|jpg|jpeg|png|xml|xls|xlsx|doc|docx|ofx|txt|zip)$/i;
const MAX_CARD_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_CARD = 25;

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

    const cardAttachments = await db
      .select({
        id: creditCardAttachments.id,
        creditCardId: creditCardAttachments.creditCardId,
        invoiceId: creditCardAttachments.invoiceId,
        attachmentCategory: creditCardAttachments.attachmentCategory,
        fileName: creditCardAttachments.fileName,
        mimeType: creditCardAttachments.mimeType,
        sizeBytes: creditCardAttachments.sizeBytes,
        createdAt: creditCardAttachments.createdAt,
      })
      .from(creditCardAttachments)
      .where(eq(creditCardAttachments.userId, userId))
      .orderBy(desc(creditCardAttachments.createdAt));

    const todayStr = new Date().toISOString().slice(0, 10);
    const currentMonth = todayStr.slice(0, 7);

    const enriched = cards.map((card) => {
      const cardInvoices = invoices.filter((inv) => inv.creditCardId === card.id);
      const cardInstallments = installments.filter((inst) => inst.creditCardId === card.id);
      const attachmentsForCard = cardAttachments.filter((att) => att.creditCardId === card.id);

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
        attachments: attachmentsForCard,
        invoices: cardInvoices.map((inv) => ({
          ...inv,
          installments: cardInstallments.filter((i) => i.invoiceId === inv.id),
          attachments: attachmentsForCard.filter((att) => att.invoiceId === inv.id),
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

// PATCH /api/credit-cards/installments/:installmentId
creditCardRouter.patch('/credit-cards/installments/:installmentId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const installmentId = Number(req.params.installmentId);
    if (!Number.isFinite(installmentId)) {
      return res.status(400).json({ error: 'Despesa de fatura inválida.' });
    }

    const [target] = await db
      .select()
      .from(creditCardInstallments)
      .where(and(eq(creditCardInstallments.id, installmentId), eq(creditCardInstallments.userId, userId)))
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: 'Despesa da fatura não encontrada.' });
    }
    if (target.status === 'paid') {
      return res.status(400).json({ error: 'Não é possível editar uma parcela de fatura já paga.' });
    }

    const [card] = await db
      .select()
      .from(creditCards)
      .where(and(eq(creditCards.id, target.creditCardId), eq(creditCards.userId, userId)))
      .limit(1);
    if (!card) {
      return res.status(404).json({ error: 'Cartão não encontrado.' });
    }

    const scope: InstallmentEditScope = req.body?.scope === 'following' ? 'following' : 'single';
    const description =
      req.body?.description !== undefined ? String(req.body.description).trim() : undefined;
    const amountCents =
      req.body?.amountCents !== undefined ? Math.round(Number(req.body.amountCents)) : undefined;
    const purchaseDate =
      req.body?.purchaseDate !== undefined ? String(req.body.purchaseDate).trim() : undefined;
    const categoryId =
      req.body?.categoryId !== undefined
        ? req.body.categoryId
          ? Number(req.body.categoryId)
          : null
        : undefined;
    const subcategoryId =
      req.body?.subcategoryId !== undefined
        ? req.body.subcategoryId
          ? Number(req.body.subcategoryId)
          : null
        : undefined;
    const costCenterId =
      req.body?.costCenterId !== undefined
        ? req.body.costCenterId
          ? Number(req.body.costCenterId)
          : null
        : undefined;
    const notes =
      req.body?.notes !== undefined
        ? req.body.notes
          ? String(req.body.notes).trim()
          : null
        : undefined;

    if (description !== undefined && !description) {
      return res.status(400).json({ error: 'Informe a descrição da despesa.' });
    }
    if (amountCents !== undefined && (!Number.isFinite(amountCents) || amountCents <= 0)) {
      return res.status(400).json({ error: 'O valor da parcela deve ser maior que zero.' });
    }
    if (purchaseDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
      return res.status(400).json({ error: 'Data da compra inválida.' });
    }

    if (categoryId) {
      const [cat] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)))
        .limit(1);
      if (!cat) return res.status(404).json({ error: 'Categoria não encontrada.' });
    }
    if (subcategoryId) {
      const [sub] = await db
        .select({ id: subcategories.id })
        .from(subcategories)
        .where(and(eq(subcategories.id, subcategoryId), eq(subcategories.userId, userId)))
        .limit(1);
      if (!sub) return res.status(404).json({ error: 'Subcategoria não encontrada.' });
    }
    if (costCenterId) {
      const [cc] = await db
        .select({ id: costCenters.id })
        .from(costCenters)
        .where(and(eq(costCenters.id, costCenterId), eq(costCenters.userId, userId)))
        .limit(1);
      if (!cc) return res.status(404).json({ error: 'Centro de custo não encontrado.' });
    }

    const siblings = await db
      .select()
      .from(creditCardInstallments)
      .where(
        and(
          eq(creditCardInstallments.userId, userId),
          eq(creditCardInstallments.purchaseGroupId, target.purchaseGroupId)
        )
      );

    const plan = planCardInstallmentUpdates({
      siblings,
      targetId: installmentId,
      scope,
      patch: {
        description,
        amountCents,
        purchaseDate,
        categoryId,
        subcategoryId,
        costCenterId,
        notes,
      },
    });

    if (plan.updates.length === 0) {
      return res.status(400).json({ error: 'Nenhuma parcela em aberto disponível para alteração.' });
    }

    if (plan.limitDeltaCents > 0) {
      const unpaidInstallments = await db
        .select({ amountCents: creditCardInstallments.amountCents })
        .from(creditCardInstallments)
        .where(
          and(
            eq(creditCardInstallments.creditCardId, card.id),
            ne(creditCardInstallments.status, 'paid')
          )
        );
      const usedCents = unpaidInstallments.reduce((sum, item) => sum + item.amountCents, 0);
      if (usedCents + plan.limitDeltaCents > card.limitTotalCents) {
        return res.status(400).json({
          error: 'Limite disponível insuficiente neste cartão para o aumento de valor solicitado.',
        });
      }
    }

    await db.transaction(async (tx) => {
      for (const upd of plan.updates) {
        await tx
          .update(creditCardInstallments)
          .set({
            description: upd.description,
            amountCents: upd.amountCents,
            purchaseDate: upd.purchaseDate,
            categoryId: upd.categoryId,
            subcategoryId: upd.subcategoryId,
            costCenterId: upd.costCenterId,
            notes: upd.notes,
          })
          .where(and(eq(creditCardInstallments.id, upd.id), eq(creditCardInstallments.userId, userId)));
      }

      for (const invoiceId of plan.affectedInvoiceIds) {
        const invInstallments = await tx
          .select({ amountCents: creditCardInstallments.amountCents })
          .from(creditCardInstallments)
          .where(eq(creditCardInstallments.invoiceId, invoiceId));
        const newTotalCents = invInstallments.reduce((sum, item) => sum + item.amountCents, 0);
        await tx
          .update(creditCardInvoices)
          .set({ totalCents: newTotalCents })
          .where(and(eq(creditCardInvoices.id, invoiceId), eq(creditCardInvoices.userId, userId)));
      }
    });

    const monthsToSync = new Set<string>();
    monthsToSync.add(target.purchaseDate.slice(0, 7));
    if (purchaseDate) monthsToSync.add(purchaseDate.slice(0, 7));
    for (const month of monthsToSync) {
      await syncBudgetAlertsForUserMonth(userId, month);
    }

    emitUserEvent(userId, 'card:updated', { cardId: card.id });
    return res.json({
      success: true,
      scope,
      updatedCount: plan.updates.length,
      skippedPaidCount: plan.skippedPaidCount,
      affectedInvoiceIds: plan.affectedInvoiceIds,
    });
  } catch (error) {
    console.error('Update card installment error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar despesa da fatura.' });
  }
});

// DELETE /api/credit-cards/installments/:installmentId
creditCardRouter.delete('/credit-cards/installments/:installmentId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const installmentId = Number(req.params.installmentId);
    if (!Number.isFinite(installmentId)) {
      return res.status(400).json({ error: 'Despesa de fatura inválida.' });
    }

    const [target] = await db
      .select()
      .from(creditCardInstallments)
      .where(and(eq(creditCardInstallments.id, installmentId), eq(creditCardInstallments.userId, userId)))
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: 'Despesa da fatura não encontrada.' });
    }
    if (target.status === 'paid') {
      return res.status(400).json({ error: 'Não é possível excluir uma parcela de fatura já paga.' });
    }

    const rawScope = req.query.scope ?? req.body?.scope;
    const scope: InstallmentEditScope = rawScope === 'following' ? 'following' : 'single';

    const siblings = await db
      .select()
      .from(creditCardInstallments)
      .where(
        and(
          eq(creditCardInstallments.userId, userId),
          eq(creditCardInstallments.purchaseGroupId, target.purchaseGroupId)
        )
      );

    const plan = planCardInstallmentDeletions({
      siblings,
      targetId: installmentId,
      scope,
    });

    if (plan.idsToDelete.length === 0) {
      return res.status(400).json({ error: 'Nenhuma parcela em aberto disponível para exclusão.' });
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(creditCardInstallments)
        .where(
          and(
            eq(creditCardInstallments.userId, userId),
            inArray(creditCardInstallments.id, plan.idsToDelete)
          )
        );

      for (const invoiceId of plan.affectedInvoiceIds) {
        const remaining = await tx
          .select({ amountCents: creditCardInstallments.amountCents })
          .from(creditCardInstallments)
          .where(eq(creditCardInstallments.invoiceId, invoiceId));
        const newTotalCents = remaining.reduce((sum, item) => sum + item.amountCents, 0);
        await tx
          .update(creditCardInvoices)
          .set({ totalCents: newTotalCents })
          .where(and(eq(creditCardInvoices.id, invoiceId), eq(creditCardInvoices.userId, userId)));
      }
    });

    for (const month of plan.affectedMonths) {
      await syncBudgetAlertsForUserMonth(userId, month);
    }

    emitUserEvent(userId, 'card:updated', { cardId: target.creditCardId });
    return res.json({
      success: true,
      scope,
      deletedCount: plan.idsToDelete.length,
      skippedPaidCount: plan.skippedPaidCount,
    });
  } catch (error) {
    console.error('Delete card installment error:', error);
    return res.status(500).json({ error: 'Erro ao excluir despesa da fatura.' });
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

// GET /api/credit-cards/:cardId/attachments
creditCardRouter.get('/credit-cards/:cardId/attachments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const cardId = Number(req.params.cardId);
    const list = await db
      .select({
        id: creditCardAttachments.id,
        creditCardId: creditCardAttachments.creditCardId,
        invoiceId: creditCardAttachments.invoiceId,
        attachmentCategory: creditCardAttachments.attachmentCategory,
        fileName: creditCardAttachments.fileName,
        mimeType: creditCardAttachments.mimeType,
        sizeBytes: creditCardAttachments.sizeBytes,
        createdAt: creditCardAttachments.createdAt,
      })
      .from(creditCardAttachments)
      .where(and(eq(creditCardAttachments.creditCardId, cardId), eq(creditCardAttachments.userId, userId)))
      .orderBy(desc(creditCardAttachments.createdAt));
    return res.json(list);
  } catch (error) {
    console.error('List credit card attachments error:', error);
    return res.status(500).json({ error: 'Erro ao listar anexos do cartão.' });
  }
});

// POST /api/credit-cards/:cardId/attachments
creditCardRouter.post('/credit-cards/:cardId/attachments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const cardId = Number(req.params.cardId);

    const [card] = await db
      .select()
      .from(creditCards)
      .where(and(eq(creditCards.id, cardId), eq(creditCards.userId, userId)))
      .limit(1);
    if (!card) return res.status(404).json({ error: 'Cartão não encontrado.' });

    const existing = await db
      .select({ id: creditCardAttachments.id })
      .from(creditCardAttachments)
      .where(and(eq(creditCardAttachments.creditCardId, cardId), eq(creditCardAttachments.userId, userId)));
    if (existing.length >= MAX_ATTACHMENTS_PER_CARD) {
      return res.status(400).json({
        error: `Limite máximo de ${MAX_ATTACHMENTS_PER_CARD} anexos por cartão atingido.`,
      });
    }

    const invoiceId = req.body?.invoiceId ? Number(req.body.invoiceId) : null;
    if (invoiceId) {
      const [inv] = await db
        .select({ id: creditCardInvoices.id })
        .from(creditCardInvoices)
        .where(
          and(
            eq(creditCardInvoices.id, invoiceId),
            eq(creditCardInvoices.creditCardId, cardId),
            eq(creditCardInvoices.userId, userId)
          )
        )
        .limit(1);
      if (!inv) return res.status(404).json({ error: 'Fatura não encontrada para este cartão.' });
    }

    const attachmentCategory = req.body?.attachmentCategory === 'invoice' || invoiceId ? 'invoice' : 'document';
    const fileName = String(req.body?.fileName || '').trim();
    const mimeType = String(req.body?.mimeType || 'application/octet-stream');
    const fileDataBase64 = String(req.body?.fileDataBase64 || '');
    const sizeBytes = Number(req.body?.sizeBytes || 0);

    if (!fileName || !fileDataBase64) {
      return res.status(400).json({ error: 'Arquivo inválido.' });
    }
    if (!ALLOWED_CARD_ATT_EXT.test(fileName)) {
      return res.status(400).json({
        error: 'Formato não permitido. Aceitos: PDF, JPG, PNG, JPEG, XML, Excel, Word, OFX, TXT e ZIP.',
      });
    }
    const actualDecodedBytes = Buffer.from(fileDataBase64, 'base64').byteLength;
    if (sizeBytes > MAX_CARD_ATTACHMENT_BYTES || actualDecodedBytes > MAX_CARD_ATTACHMENT_BYTES) {
      return res.status(400).json({ error: 'Cada arquivo deve ter no máximo 10 MB.' });
    }

    const [saved] = await db
      .insert(creditCardAttachments)
      .values({
        userId,
        creditCardId: cardId,
        invoiceId,
        attachmentCategory,
        fileName,
        mimeType,
        sizeBytes: actualDecodedBytes || sizeBytes,
        fileDataBase64,
      })
      .returning({
        id: creditCardAttachments.id,
        creditCardId: creditCardAttachments.creditCardId,
        invoiceId: creditCardAttachments.invoiceId,
        attachmentCategory: creditCardAttachments.attachmentCategory,
        fileName: creditCardAttachments.fileName,
        mimeType: creditCardAttachments.mimeType,
        sizeBytes: creditCardAttachments.sizeBytes,
        createdAt: creditCardAttachments.createdAt,
      });

    emitUserEvent(userId, 'card:updated', { cardId });
    return res.status(201).json(saved);
  } catch (error) {
    console.error('Upload credit card attachment error:', error);
    return res.status(500).json({ error: 'Erro ao salvar anexo do cartão.' });
  }
});

// GET /api/credit-cards/attachments/:attachmentId/download
creditCardRouter.get('/credit-cards/attachments/:attachmentId/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const attachmentId = Number(req.params.attachmentId);
    const [att] = await db
      .select()
      .from(creditCardAttachments)
      .where(and(eq(creditCardAttachments.id, attachmentId), eq(creditCardAttachments.userId, userId)))
      .limit(1);
    if (!att) return res.status(404).json({ error: 'Anexo não encontrado.' });

    return res.json(att);
  } catch (error) {
    console.error('Download credit card attachment error:', error);
    return res.status(500).json({ error: 'Erro ao baixar anexo do cartão.' });
  }
});

// DELETE /api/credit-cards/attachments/:attachmentId
creditCardRouter.delete('/credit-cards/attachments/:attachmentId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const attachmentId = Number(req.params.attachmentId);
    const [existing] = await db
      .select({ creditCardId: creditCardAttachments.creditCardId })
      .from(creditCardAttachments)
      .where(and(eq(creditCardAttachments.id, attachmentId), eq(creditCardAttachments.userId, userId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Anexo não encontrado.' });

    await db
      .delete(creditCardAttachments)
      .where(and(eq(creditCardAttachments.id, attachmentId), eq(creditCardAttachments.userId, userId)));
    emitUserEvent(userId, 'card:updated', { cardId: existing.creditCardId });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete credit card attachment error:', error);
    return res.status(500).json({ error: 'Erro ao excluir anexo do cartão.' });
  }
});
