import { Router } from 'express';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  accounts,
  accountsPayable,
  accountsReceivable,
  transactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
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
