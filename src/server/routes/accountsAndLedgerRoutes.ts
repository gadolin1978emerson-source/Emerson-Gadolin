import { Router } from 'express';
import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from '../../db/index.ts';
import {
  accounts,
  bankInstitutions,
  categories,
  contacts,
  costCenters,
  paymentMethods,
  subcategories,
  transactionAttachments,
  transactionFillRules,
  transactions,
  transfers,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  computeAccountBalances,
  computeNextDailyDocumentNumber,
  formatDailyDocumentNumber,
  matchTransactionFillRule,
  normalizeRuleText,
  splitInstallments,
} from '../financeRules.ts';
import { syncBudgetAlertsForUserMonth } from '../budgetAlerts.ts';
import { emitUserEvent } from '../realtime.ts';

export const accountsLedgerRouter = Router();

const ALLOWED_MIME_OR_EXT = /\.(pdf|jpg|jpeg|png|xml|xls|xlsx|doc|docx|ofx|txt|zip)$/i;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TX = 10;

function addDateOffset(dateStr: string, recurrence: string, index: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (recurrence === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + index * 7);
  } else if (recurrence === 'yearly') {
    dt.setUTCFullYear(dt.getUTCFullYear() + index);
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + index);
  }
  return dt.toISOString().slice(0, 10);
}

// GET /api/institutions
accountsLedgerRouter.get('/institutions', requireAuth, async (_req, res) => {
  try {
    const list = await db.select().from(bankInstitutions);
    return res.json(list);
  } catch (error) {
    console.error('Get institutions error:', error);
    return res.status(500).json({ error: 'Erro ao carregar instituições bancárias.' });
  }
});

// GET /api/accounts
accountsLedgerRouter.get('/accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const includeArchived = req.query.includeArchived === 'true';

    const userAccounts = await db
      .select()
      .from(accounts)
      .where(includeArchived ? eq(accounts.userId, userId) : and(eq(accounts.userId, userId), eq(accounts.isArchived, false)));

    const institutions = await db.select().from(bankInstitutions);
    const instMap = new Map(institutions.map((i) => [i.id, i]));

    const userTxs = await db.select().from(transactions).where(eq(transactions.userId, userId));
    const txByAccount = new Map<number, typeof userTxs>();
    for (const tx of userTxs) {
      if (!txByAccount.has(tx.accountId)) txByAccount.set(tx.accountId, []);
      txByAccount.get(tx.accountId)!.push(tx);
    }

    const monthPrefix = new Date().toISOString().slice(0, 7);

    const enriched = userAccounts.map((acc) => {
      const accTxs = txByAccount.get(acc.id) || [];
      const balances = computeAccountBalances(acc.initialBalanceCents, accTxs);
      const periodDeltaCents = accTxs
        .filter((t) => t.isSettled && t.competenceDate.startsWith(monthPrefix))
        .reduce((sum, t) => sum + (t.type === 'income' || t.type === 'transfer_in' ? t.amountCents : -t.amountCents), 0);

      return {
        ...acc,
        institution: acc.institutionId ? instMap.get(acc.institutionId) || null : null,
        currentBalanceCents: balances.currentBalanceCents,
        projectedBalanceCents: balances.projectedBalanceCents,
        periodDeltaCents,
      };
    });

    return res.json(enriched);
  } catch (error) {
    console.error('Get accounts error:', error);
    return res.status(500).json({ error: 'Erro ao carregar contas bancárias.' });
  }
});

// POST /api/accounts
accountsLedgerRouter.post('/accounts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Informe o nome da conta.' });

    const [created] = await db
      .insert(accounts)
      .values({
        userId,
        institutionId: req.body?.institutionId ? Number(req.body.institutionId) : null,
        name,
        accountType: String(req.body?.accountType || 'corrente'),
        agency: req.body?.agency ? String(req.body.agency) : null,
        accountNumber: req.body?.accountNumber ? String(req.body.accountNumber) : null,
        initialBalanceCents: Math.round(Number(req.body?.initialBalanceCents || 0)),
        initialBalanceDate: String(req.body?.initialBalanceDate || new Date().toISOString().slice(0, 10)),
        color: String(req.body?.color || '#142B35'),
        icon: String(req.body?.icon || 'landmark'),
        notes: req.body?.notes ? String(req.body.notes) : null,
      })
      .returning();

    emitUserEvent(userId, 'account:created', { accountId: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create account error:', error);
    return res.status(500).json({ error: 'Erro ao criar conta bancária.' });
  }
});

// PATCH /api/accounts/:id
accountsLedgerRouter.patch('/accounts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);

    const existing = await db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId))).limit(1);
    if (existing.length === 0) return res.status(404).json({ error: 'Conta não encontrada.' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim();
    if (req.body?.institutionId !== undefined) updates.institutionId = req.body.institutionId ? Number(req.body.institutionId) : null;
    if (req.body?.accountType !== undefined) updates.accountType = String(req.body.accountType);
    if (req.body?.agency !== undefined) updates.agency = req.body.agency ? String(req.body.agency) : null;
    if (req.body?.accountNumber !== undefined) updates.accountNumber = req.body.accountNumber ? String(req.body.accountNumber) : null;
    if (req.body?.initialBalanceCents !== undefined) updates.initialBalanceCents = Math.round(Number(req.body.initialBalanceCents));
    if (req.body?.initialBalanceDate !== undefined) updates.initialBalanceDate = String(req.body.initialBalanceDate);
    if (req.body?.color !== undefined) updates.color = String(req.body.color);
    if (req.body?.notes !== undefined) updates.notes = req.body.notes ? String(req.body.notes) : null;
    if (req.body?.isArchived !== undefined) updates.isArchived = Boolean(req.body.isArchived);

    const [updated] = await db
      .update(accounts)
      .set(updates)
      .where(and(eq(accounts.id, id), eq(accounts.userId, userId)))
      .returning();

    emitUserEvent(userId, 'account:updated', { accountId: id });
    return res.json(updated);
  } catch (error) {
    console.error('Update account error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar conta.' });
  }
});

// DELETE /api/accounts/:id
accountsLedgerRouter.delete('/accounts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
    emitUserEvent(userId, 'account:deleted', { accountId: id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete account error:', error);
    return res.status(500).json({ error: 'Erro ao excluir conta.' });
  }
});

// GET /api/accounts/:id/statement
accountsLedgerRouter.get('/accounts/:id/statement', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const accountId = Number(req.params.id);
    const startDate = String(req.query.startDate || '1900-01-01');
    const endDate = String(req.query.endDate || '2999-12-31');
    const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
    const txType = req.query.type ? String(req.query.type) : null;

    const [account] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);
    if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });

    const allTxs = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.userId, userId), eq(transactions.accountId, accountId)));

    // Sort chronologically
    allTxs.sort((a, b) => (a.settlementDate || a.dueDate).localeCompare(b.settlementDate || b.dueDate) || a.id - b.id);

    let runningBalanceCents = account.initialBalanceCents;
    let openingBalanceCents = account.initialBalanceCents;

    const rows: Array<Record<string, unknown>> = [];

    for (const tx of allTxs) {
      const effectiveDate = tx.settlementDate || tx.dueDate;
      const isCredit = tx.type === 'income' || tx.type === 'transfer_in';
      const signed = isCredit ? tx.amountCents : -tx.amountCents;

      if (effectiveDate < startDate) {
        if (tx.isSettled) openingBalanceCents += signed;
        runningBalanceCents += tx.isSettled ? signed : 0;
        continue;
      }

      if (effectiveDate > endDate) continue;
      if (categoryId && tx.categoryId !== categoryId) continue;
      if (txType && tx.type !== txType) continue;

      if (tx.isSettled) runningBalanceCents += signed;

      rows.push({
        id: tx.id,
        date: effectiveDate,
        description: tx.description,
        type: tx.type,
        categoryId: tx.categoryId,
        isSettled: tx.isSettled,
        creditCents: isCredit ? tx.amountCents : 0,
        debitCents: isCredit ? 0 : tx.amountCents,
        accumulatedBalanceCents: runningBalanceCents,
      });
    }

    return res.json({
      account,
      openingBalanceCents,
      closingBalanceCents: runningBalanceCents,
      entries: rows,
    });
  } catch (error) {
    console.error('Get statement error:', error);
    return res.status(500).json({ error: 'Erro ao gerar extrato bancário.' });
  }
});

// GET /api/transactions
accountsLedgerRouter.get('/transactions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const all = await db
      .select()
      .from(transactions)
      .where(eq(transactions.userId, userId))
      .orderBy(desc(transactions.competenceDate), desc(transactions.id));

    const attachmentCounts = await db
      .select({ transactionId: transactionAttachments.transactionId, id: transactionAttachments.id })
      .from(transactionAttachments)
      .where(eq(transactionAttachments.userId, userId));

    const countMap = new Map<number, number>();
    for (const a of attachmentCounts) {
      countMap.set(a.transactionId, (countMap.get(a.transactionId) || 0) + 1);
    }

    return res.json(
      all.map((t) => ({
        ...t,
        attachmentCount: countMap.get(t.id) || 0,
      }))
    );
  } catch (error) {
    console.error('Get transactions error:', error);
    return res.status(500).json({ error: 'Erro ao carregar lançamentos.' });
  }
});

// GET /api/transactions/next-document-number
accountsLedgerRouter.get('/transactions/next-document-number', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const dateISO = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : new Date().toISOString().slice(0, 10);

    const existingDocs = await db
      .select({ documentNumber: transactions.documentNumber })
      .from(transactions)
      .where(and(eq(transactions.userId, userId), isNotNull(transactions.documentNumber)));

    const nextDoc = computeNextDailyDocumentNumber(
      existingDocs.map((d) => d.documentNumber),
      dateISO
    );
    return res.json(nextDoc);
  } catch (error) {
    console.error('Get next document number error:', error);
    return res.status(500).json({ error: 'Erro ao calcular próximo número de documento.' });
  }
});

// POST /api/transactions
accountsLedgerRouter.post('/transactions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const type = String(req.body?.type || 'expense');
    if (type !== 'income' && type !== 'expense') {
      return res.status(400).json({ error: 'Tipo de lançamento inválido.' });
    }

    const description = String(req.body?.description || '').trim();
    const amountCents = Math.round(Number(req.body?.amountCents || 0));
    const accountId = Number(req.body?.accountId);
    const competenceDate = String(req.body?.competenceDate || new Date().toISOString().slice(0, 10));
    const dueDate = String(req.body?.dueDate || competenceDate);
    const isSettled = req.body?.isSettled !== undefined ? Boolean(req.body.isSettled) : true;
    const settlementDate = isSettled ? String(req.body?.settlementDate || dueDate) : null;
    const categoryId = req.body?.categoryId ? Number(req.body.categoryId) : null;
    const subcategoryId = req.body?.subcategoryId ? Number(req.body.subcategoryId) : null;
    const costCenterId = req.body?.costCenterId ? Number(req.body.costCenterId) : null;
    const contactId = req.body?.contactId ? Number(req.body.contactId) : null;
    const paymentMethodId = req.body?.paymentMethodId ? Number(req.body.paymentMethodId) : null;
    const notes = req.body?.notes ? String(req.body.notes) : null;

    const recurrenceType = String(req.body?.recurrenceType || 'none');
    const recurrenceCount = Math.min(Math.max(Number(req.body?.recurrenceCount || 1), 1), 60);
    const totalInstallments = Math.min(Math.max(Number(req.body?.totalInstallments || 1), 1), 60);

    if (!description) return res.status(400).json({ error: 'Informe a descrição do lançamento.' });
    if (amountCents <= 0) return res.status(400).json({ error: 'O valor deve ser maior que zero.' });

    const [ownAccount] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId)))
      .limit(1);
    if (!ownAccount) return res.status(404).json({ error: 'Conta bancária não encontrada.' });

    const rawDocDate = typeof req.body?.documentDate === 'string' ? req.body.documentDate.trim() : '';
    const docDateISO = /^\d{4}-\d{2}-\d{2}$/.test(rawDocDate) ? rawDocDate : new Date().toISOString().slice(0, 10);
    const manualDocNumber =
      req.body?.documentNumber !== undefined && req.body?.documentNumber !== null
        ? String(req.body.documentNumber).trim()
        : '';
    const autoDocumentNumber = req.body?.autoDocumentNumber !== false;

    const existingDocs = await db
      .select({ documentNumber: transactions.documentNumber })
      .from(transactions)
      .where(and(eq(transactions.userId, userId), isNotNull(transactions.documentNumber)));

    let nextDocSeq = computeNextDailyDocumentNumber(
      existingDocs.map((d) => d.documentNumber),
      docDateISO
    ).sequence;

    const resolveRowDocNumber = (index: number): string => {
      if (!autoDocumentNumber && manualDocNumber && index === 0) {
        return manualDocNumber;
      }
      const formatted = formatDailyDocumentNumber(nextDocSeq, docDateISO);
      nextDocSeq += 1;
      return formatted;
    };

    const createdRows = [];

    if (totalInstallments > 1) {
      const parts = splitInstallments(amountCents, totalInstallments);
      const groupId = `inst_${crypto.randomUUID()}`;
      for (let i = 0; i < totalInstallments; i++) {
        const instComp = addDateOffset(competenceDate, 'monthly', i);
        const instDue = addDateOffset(dueDate, 'monthly', i);
        const instSettled = i === 0 ? isSettled : false;
        const [row] = await db
          .insert(transactions)
          .values({
            userId,
            type,
            description: `${description} (${i + 1}/${totalInstallments})`,
            documentNumber: resolveRowDocNumber(i),
            amountCents: parts[i],
            competenceDate: instComp,
            dueDate: instDue,
            settlementDate: instSettled ? settlementDate || instDue : null,
            isSettled: instSettled,
            categoryId,
            subcategoryId,
            accountId,
            costCenterId,
            contactId,
            paymentMethodId,
            installmentNumber: i + 1,
            totalInstallments,
            installmentGroupId: groupId,
            notes,
          })
          .returning();
        createdRows.push(row);
      }
    } else if (recurrenceType !== 'none' && recurrenceCount > 1) {
      const groupId = `rec_${crypto.randomUUID()}`;
      for (let i = 0; i < recurrenceCount; i++) {
        const recComp = addDateOffset(competenceDate, recurrenceType, i);
        const recDue = addDateOffset(dueDate, recurrenceType, i);
        const recSettled = i === 0 ? isSettled : false;
        const [row] = await db
          .insert(transactions)
          .values({
            userId,
            type,
            description,
            documentNumber: resolveRowDocNumber(i),
            amountCents,
            competenceDate: recComp,
            dueDate: recDue,
            settlementDate: recSettled ? settlementDate || recDue : null,
            isSettled: recSettled,
            categoryId,
            subcategoryId,
            accountId,
            costCenterId,
            contactId,
            paymentMethodId,
            recurrenceType,
            recurrenceGroupId: groupId,
            notes,
          })
          .returning();
        createdRows.push(row);
      }
    } else {
      const [row] = await db
        .insert(transactions)
        .values({
          userId,
          type,
          description,
          documentNumber: resolveRowDocNumber(0),
          amountCents,
          competenceDate,
          dueDate,
          settlementDate,
          isSettled,
          categoryId,
          subcategoryId,
          accountId,
          costCenterId,
          contactId,
          paymentMethodId,
          recurrenceType,
          notes,
        })
        .returning();
      createdRows.push(row);
    }

    if (type === 'expense') {
      const affectedMonths = Array.from(new Set(createdRows.map((r) => r.competenceDate.slice(0, 7))));
      for (const m of affectedMonths) {
        await syncBudgetAlertsForUserMonth(userId, m);
      }
    }

    const appliedFillRuleId = req.body?.appliedFillRuleId ? Number(req.body.appliedFillRuleId) : null;
    if (appliedFillRuleId && Number.isInteger(appliedFillRuleId) && appliedFillRuleId > 0) {
      await db
        .update(transactionFillRules)
        .set({
          usageCount: sql`${transactionFillRules.usageCount} + 1`,
          lastUsedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(transactionFillRules.id, appliedFillRuleId), eq(transactionFillRules.userId, userId)));
    }

    emitUserEvent(userId, 'transaction:created', { count: createdRows.length });
    return res.status(201).json(createdRows.length === 1 ? createdRows[0] : createdRows);
  } catch (error) {
    console.error('Create transaction error:', error);
    return res.status(500).json({ error: 'Erro ao criar lançamento.' });
  }
});

// PATCH /api/transactions/:id
accountsLedgerRouter.patch('/transactions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);

    const existing = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .limit(1);
    if (existing.length === 0) return res.status(404).json({ error: 'Lançamento não encontrado.' });

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (req.body?.description !== undefined) updates.description = String(req.body.description).trim();
    if (req.body?.documentNumber !== undefined) {
      updates.documentNumber = req.body.documentNumber ? String(req.body.documentNumber).trim() : null;
    }
    if (req.body?.amountCents !== undefined) updates.amountCents = Math.round(Number(req.body.amountCents));
    if (req.body?.competenceDate !== undefined) updates.competenceDate = String(req.body.competenceDate);
    if (req.body?.dueDate !== undefined) updates.dueDate = String(req.body.dueDate);
    if (req.body?.isSettled !== undefined) {
      updates.isSettled = Boolean(req.body.isSettled);
      updates.settlementDate = req.body.isSettled
        ? String(req.body.settlementDate || new Date().toISOString().slice(0, 10))
        : null;
    }
    if (req.body?.categoryId !== undefined) updates.categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    if (req.body?.subcategoryId !== undefined) updates.subcategoryId = req.body.subcategoryId ? Number(req.body.subcategoryId) : null;
    if (req.body?.accountId !== undefined) updates.accountId = Number(req.body.accountId);
    if (req.body?.costCenterId !== undefined) updates.costCenterId = req.body.costCenterId ? Number(req.body.costCenterId) : null;
    if (req.body?.contactId !== undefined) updates.contactId = req.body.contactId ? Number(req.body.contactId) : null;
    if (req.body?.paymentMethodId !== undefined) updates.paymentMethodId = req.body.paymentMethodId ? Number(req.body.paymentMethodId) : null;
    if (req.body?.notes !== undefined) updates.notes = req.body.notes ? String(req.body.notes) : null;

    const [updated] = await db
      .update(transactions)
      .set(updates)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .returning();

    if (existing[0].type === 'expense' || updated.type === 'expense') {
      const affectedMonths = Array.from(
        new Set([existing[0].competenceDate.slice(0, 7), updated.competenceDate.slice(0, 7)])
      );
      for (const m of affectedMonths) {
        await syncBudgetAlertsForUserMonth(userId, m);
      }
    }

    emitUserEvent(userId, 'transaction:updated', { transactionId: id });
    return res.json(updated);
  } catch (error) {
    console.error('Update transaction error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar lançamento.' });
  }
});

// DELETE /api/transactions/:id
accountsLedgerRouter.delete('/transactions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const [existing] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
      .limit(1);
    await db.delete(transactions).where(and(eq(transactions.id, id), eq(transactions.userId, userId)));
    if (existing && existing.type === 'expense') {
      await syncBudgetAlertsForUserMonth(userId, existing.competenceDate.slice(0, 7));
    }
    emitUserEvent(userId, 'transaction:deleted', { transactionId: id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete transaction error:', error);
    return res.status(500).json({ error: 'Erro ao excluir lançamento.' });
  }
});

// GET /api/transactions/:id/attachments
accountsLedgerRouter.get('/transactions/:id/attachments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const transactionId = Number(req.params.id);
    const list = await db
      .select({
        id: transactionAttachments.id,
        transactionId: transactionAttachments.transactionId,
        fileName: transactionAttachments.fileName,
        mimeType: transactionAttachments.mimeType,
        sizeBytes: transactionAttachments.sizeBytes,
        createdAt: transactionAttachments.createdAt,
      })
      .from(transactionAttachments)
      .where(and(eq(transactionAttachments.transactionId, transactionId), eq(transactionAttachments.userId, userId)));
    return res.json(list);
  } catch (error) {
    console.error('List attachments error:', error);
    return res.status(500).json({ error: 'Erro ao listar anexos.' });
  }
});

// POST /api/transactions/:id/attachments
accountsLedgerRouter.post('/transactions/:id/attachments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const transactionId = Number(req.params.id);

    const [tx] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, transactionId), eq(transactions.userId, userId)))
      .limit(1);
    if (!tx) return res.status(404).json({ error: 'Lançamento não encontrado.' });

    const existing = await db
      .select({ id: transactionAttachments.id })
      .from(transactionAttachments)
      .where(and(eq(transactionAttachments.transactionId, transactionId), eq(transactionAttachments.userId, userId)));

    if (existing.length >= MAX_ATTACHMENTS_PER_TX) {
      return res.status(400).json({ error: `Limite máximo de ${MAX_ATTACHMENTS_PER_TX} arquivos por lançamento atingido.` });
    }

    const fileName = String(req.body?.fileName || '').trim();
    const mimeType = String(req.body?.mimeType || 'application/octet-stream');
    const fileDataBase64 = String(req.body?.fileDataBase64 || '');
    const sizeBytes = Number(req.body?.sizeBytes || 0);

    if (!fileName || !fileDataBase64) {
      return res.status(400).json({ error: 'Arquivo inválido.' });
    }
    if (!ALLOWED_MIME_OR_EXT.test(fileName)) {
      return res.status(400).json({
        error: 'Formato não permitido. Aceitos: PDF, JPG, PNG, JPEG, XML, Excel, Word, OFX, TXT e ZIP.',
      });
    }
    const actualDecodedBytes = Buffer.from(fileDataBase64, 'base64').byteLength;
    if (sizeBytes > MAX_ATTACHMENT_BYTES || actualDecodedBytes > MAX_ATTACHMENT_BYTES) {
      return res.status(400).json({ error: 'Cada arquivo deve ter no máximo 10 MB.' });
    }

    const [saved] = await db
      .insert(transactionAttachments)
      .values({
        userId,
        transactionId,
        fileName,
        mimeType,
        sizeBytes,
        fileDataBase64,
      })
      .returning({
        id: transactionAttachments.id,
        transactionId: transactionAttachments.transactionId,
        fileName: transactionAttachments.fileName,
        mimeType: transactionAttachments.mimeType,
        sizeBytes: transactionAttachments.sizeBytes,
        createdAt: transactionAttachments.createdAt,
      });

    return res.status(201).json(saved);
  } catch (error) {
    console.error('Upload attachment error:', error);
    return res.status(500).json({ error: 'Erro ao salvar anexo.' });
  }
});

// GET /api/attachments/:attachmentId/download
accountsLedgerRouter.get('/attachments/:attachmentId/download', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const attachmentId = Number(req.params.attachmentId);
    const [att] = await db
      .select()
      .from(transactionAttachments)
      .where(and(eq(transactionAttachments.id, attachmentId), eq(transactionAttachments.userId, userId)))
      .limit(1);
    if (!att) return res.status(404).json({ error: 'Anexo não encontrado.' });

    return res.json(att);
  } catch (error) {
    console.error('Download attachment error:', error);
    return res.status(500).json({ error: 'Erro ao baixar anexo.' });
  }
});

// DELETE /api/attachments/:attachmentId
accountsLedgerRouter.delete('/attachments/:attachmentId', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const attachmentId = Number(req.params.attachmentId);
    await db
      .delete(transactionAttachments)
      .where(and(eq(transactionAttachments.id, attachmentId), eq(transactionAttachments.userId, userId)));
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete attachment error:', error);
    return res.status(500).json({ error: 'Erro ao excluir anexo.' });
  }
});

// GET /api/transfers
accountsLedgerRouter.get('/transfers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const list = await db
      .select()
      .from(transfers)
      .where(eq(transfers.userId, userId))
      .orderBy(desc(transfers.transferDate), desc(transfers.id));
    return res.json(list);
  } catch (error) {
    console.error('List transfers error:', error);
    return res.status(500).json({ error: 'Erro ao listar transferências.' });
  }
});

// POST /api/transfers
accountsLedgerRouter.post('/transfers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const fromAccountId = Number(req.body?.fromAccountId);
    const toAccountId = Number(req.body?.toAccountId);
    const amountCents = Math.round(Number(req.body?.amountCents || 0));
    const transferDate = String(req.body?.transferDate || new Date().toISOString().slice(0, 10));
    const description = String(req.body?.description || 'Transferência entre contas').trim();

    if (fromAccountId === toAccountId) {
      return res.status(400).json({ error: 'A conta de origem e destino devem ser diferentes.' });
    }
    if (amountCents <= 0) {
      return res.status(400).json({ error: 'O valor da transferência deve ser maior que zero.' });
    }

    const userAccs = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), inArray(accounts.id, [fromAccountId, toAccountId])));
    if (userAccs.length !== 2) {
      return res.status(404).json({ error: 'Contas informadas não encontradas.' });
    }

    const fromAcc = userAccs.find((a) => a.id === fromAccountId)!;
    const toAcc = userAccs.find((a) => a.id === toAccountId)!;

    const created = await db.transaction(async (tx) => {
      const [tr] = await tx
        .insert(transfers)
        .values({
          userId,
          fromAccountId,
          toAccountId,
          amountCents,
          transferDate,
          description,
        })
        .returning();

      await tx.insert(transactions).values([
        {
          userId,
          type: 'transfer_out',
          description: `${description} → ${toAcc.name}`,
          amountCents,
          competenceDate: transferDate,
          dueDate: transferDate,
          settlementDate: transferDate,
          isSettled: true,
          accountId: fromAccountId,
          transferId: tr.id,
        },
        {
          userId,
          type: 'transfer_in',
          description: `${description} ← ${fromAcc.name}`,
          amountCents,
          competenceDate: transferDate,
          dueDate: transferDate,
          settlementDate: transferDate,
          isSettled: true,
          accountId: toAccountId,
          transferId: tr.id,
        },
      ]);

      return tr;
    });

    emitUserEvent(userId, 'transfer:created', { transferId: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create transfer error:', error);
    return res.status(500).json({ error: 'Erro ao realizar transferência.' });
  }
});

// DELETE /api/transfers/:id
accountsLedgerRouter.delete('/transfers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(transfers).where(and(eq(transfers.id, id), eq(transfers.userId, userId)));
    emitUserEvent(userId, 'transfer:deleted', { transferId: id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete transfer error:', error);
    return res.status(500).json({ error: 'Erro ao excluir transferência.' });
  }
});

// ===== TRANSACTION FILL RULES (Auto-fill rules for new income/expense) =====

async function sanitizeRuleReferences(userId: number, body: Record<string, unknown>) {
  const toPosInt = (v: unknown) => {
    const n = Number(v);
    return Number.isInteger(n) && n > 0 ? n : null;
  };

  const reqAccountId = toPosInt(body.accountId);
  const reqCategoryId = toPosInt(body.categoryId);
  const reqSubcategoryId = toPosInt(body.subcategoryId);
  const reqCostCenterId = toPosInt(body.costCenterId);
  const reqContactId = toPosInt(body.contactId);
  const reqMatchContactId = toPosInt(body.matchContactId);
  const reqPaymentMethodId = toPosInt(body.paymentMethodId);

  const [accRow, catRow, subRow, ccRow, contRow, matchContRow, pmRow] = await Promise.all([
    reqAccountId
      ? db.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.id, reqAccountId), eq(accounts.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqCategoryId
      ? db.select({ id: categories.id }).from(categories).where(and(eq(categories.id, reqCategoryId), eq(categories.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqSubcategoryId
      ? db.select({ id: subcategories.id }).from(subcategories).where(and(eq(subcategories.id, reqSubcategoryId), eq(subcategories.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqCostCenterId
      ? db.select({ id: costCenters.id }).from(costCenters).where(and(eq(costCenters.id, reqCostCenterId), eq(costCenters.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqContactId
      ? db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, reqContactId), eq(contacts.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqMatchContactId
      ? db.select({ id: contacts.id }).from(contacts).where(and(eq(contacts.id, reqMatchContactId), eq(contacts.userId, userId))).limit(1)
      : Promise.resolve([]),
    reqPaymentMethodId
      ? db.select({ id: paymentMethods.id }).from(paymentMethods).where(and(eq(paymentMethods.id, reqPaymentMethodId), eq(paymentMethods.userId, userId))).limit(1)
      : Promise.resolve([]),
  ]);

  return {
    accountId: accRow[0]?.id ?? null,
    categoryId: catRow[0]?.id ?? null,
    subcategoryId: subRow[0]?.id ?? null,
    costCenterId: ccRow[0]?.id ?? null,
    contactId: contRow[0]?.id ?? null,
    matchContactId: matchContRow[0]?.id ?? null,
    paymentMethodId: pmRow[0]?.id ?? null,
  };
}

// GET /api/transaction-fill-rules
accountsLedgerRouter.get('/transaction-fill-rules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const list = await db
      .select()
      .from(transactionFillRules)
      .where(eq(transactionFillRules.userId, userId))
      .orderBy(desc(transactionFillRules.usageCount), desc(transactionFillRules.id));
    return res.json(list);
  } catch (error) {
    console.error('List transaction fill rules error:', error);
    return res.status(500).json({ error: 'Erro ao carregar regras de preenchimento.' });
  }
});

// POST /api/transaction-fill-rules/match
accountsLedgerRouter.post('/transaction-fill-rules/match', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const rawType = String(req.body?.type || 'expense');
    const type: 'income' | 'expense' = rawType === 'income' ? 'income' : 'expense';
    const description = String(req.body?.description || '');
    const contactId = req.body?.contactId ? Number(req.body.contactId) : null;

    if (normalizeRuleText(description).length < 2 && !contactId) {
      return res.json({ match: null });
    }

    const activeRules = await db
      .select()
      .from(transactionFillRules)
      .where(and(eq(transactionFillRules.userId, userId), eq(transactionFillRules.isActive, true)));

    const match = matchTransactionFillRule(activeRules, {
      type,
      description,
      contactId,
    });

    return res.json({ match });
  } catch (error) {
    console.error('Match transaction fill rule error:', error);
    return res.status(500).json({ error: 'Erro ao buscar regra de preenchimento.' });
  }
});

// POST /api/transaction-fill-rules
accountsLedgerRouter.post('/transaction-fill-rules', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const body = (req.body || {}) as Record<string, unknown>;
    const rawType = String(body.transactionType || 'expense');
    const transactionType =
      rawType === 'income' || rawType === 'expense' || rawType === 'both' ? rawType : 'expense';
    const rawMode = String(body.matchMode || 'contains');
    const matchMode =
      rawMode === 'exact' || rawMode === 'starts_with' || rawMode === 'contains' ? rawMode : 'contains';

    const matchText = String(body.matchText || '').trim();
    const normalizedMatchText = normalizeRuleText(matchText);
    const refs = await sanitizeRuleReferences(userId, body);

    if (normalizedMatchText.length < 2 && !refs.matchContactId) {
      return res.status(400).json({
        error: 'Informe uma palavra-chave com pelo menos 2 caracteres ou vincule um contato para a regra.',
      });
    }

    const name = String(body.name || '').trim() || matchText || 'Regra automática';
    const rawAmount = body.amountCents !== undefined && body.amountCents !== null ? Math.round(Number(body.amountCents)) : null;
    const amountCents = rawAmount !== null && Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : null;
    const fillDescription = body.fillDescription ? String(body.fillDescription).trim() : null;
    const isSettled = typeof body.isSettled === 'boolean' ? body.isSettled : null;
    const recurrenceType =
      typeof body.recurrenceType === 'string' && ['none', 'weekly', 'monthly', 'yearly'].includes(body.recurrenceType)
        ? body.recurrenceType
        : null;
    const notes = body.notes ? String(body.notes).trim() : null;

    const [created] = await db
      .insert(transactionFillRules)
      .values({
        userId,
        name,
        transactionType,
        matchMode,
        matchText,
        normalizedMatchText,
        matchContactId: refs.matchContactId,
        fillDescription,
        amountCents,
        accountId: refs.accountId,
        categoryId: refs.categoryId,
        subcategoryId: refs.subcategoryId,
        costCenterId: refs.costCenterId,
        contactId: refs.contactId,
        paymentMethodId: refs.paymentMethodId,
        isSettled,
        recurrenceType,
        notes,
        isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      })
      .returning();

    emitUserEvent(userId, 'fill_rule:updated', { ruleId: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create transaction fill rule error:', error);
    return res.status(500).json({ error: 'Erro ao criar regra de preenchimento.' });
  }
});

// PATCH /api/transaction-fill-rules/:id
accountsLedgerRouter.patch('/transaction-fill-rules/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Regra inválida.' });
    }

    const [existing] = await db
      .select()
      .from(transactionFillRules)
      .where(and(eq(transactionFillRules.id, id), eq(transactionFillRules.userId, userId)))
      .limit(1);
    if (!existing) return res.status(404).json({ error: 'Regra não encontrada.' });

    const body = (req.body || {}) as Record<string, unknown>;
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.isActive !== undefined) updates.isActive = Boolean(body.isActive);
    if (body.name !== undefined) updates.name = String(body.name).trim() || existing.name;
    if (body.matchMode !== undefined) {
      const m = String(body.matchMode);
      if (m === 'contains' || m === 'exact' || m === 'starts_with') updates.matchMode = m;
    }
    if (body.matchText !== undefined) {
      const mt = String(body.matchText).trim();
      updates.matchText = mt;
      updates.normalizedMatchText = normalizeRuleText(mt);
    }

    const [updated] = await db
      .update(transactionFillRules)
      .set(updates)
      .where(and(eq(transactionFillRules.id, id), eq(transactionFillRules.userId, userId)))
      .returning();

    emitUserEvent(userId, 'fill_rule:updated', { ruleId: id });
    return res.json(updated);
  } catch (error) {
    console.error('Update transaction fill rule error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar regra de preenchimento.' });
  }
});

// DELETE /api/transaction-fill-rules/:id
accountsLedgerRouter.delete('/transaction-fill-rules/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db
      .delete(transactionFillRules)
      .where(and(eq(transactionFillRules.id, id), eq(transactionFillRules.userId, userId)));
    emitUserEvent(userId, 'fill_rule:updated', { ruleId: id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete transaction fill rule error:', error);
    return res.status(500).json({ error: 'Erro ao excluir regra de preenchimento.' });
  }
});
