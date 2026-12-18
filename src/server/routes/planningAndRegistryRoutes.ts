import { Router } from 'express';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  accounts,
  assets,
  budgetAlerts,
  budgets,
  categories,
  contacts,
  costCenters,
  creditCardInstallments,
  goalContributions,
  goals,
  liabilities,
  notifications,
  paymentMethods,
  subcategories,
  transactions,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  addMonthsToYYYYMM,
  aggregateThreeMonthSpendingHistory,
  computeAccountBalances,
  evaluateBudgetStatus,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  validateCNPJ,
  validateCPF,
} from '../financeRules.ts';
import { computeBudgetSpent, parseAlertThresholds, syncBudgetAlertsForUserMonth } from '../budgetAlerts.ts';
import {
  type BudgetGoalMode,
  GeminiSuggestionError,
  generateGeminiBudgetSuggestions,
} from '../budgetSuggestions.ts';
import { emitUserEvent } from '../realtime.ts';

export const planningRegistryRouter = Router();

// ===== BUDGETS =====
planningRegistryRouter.get('/budgets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));

    // Keep alert records synchronized with latest transactions and card purchases
    await syncBudgetAlertsForUserMonth(userId, month);

    const userBudgets = await db
      .select()
      .from(budgets)
      .where(and(eq(budgets.userId, userId), eq(budgets.month, month)));

    if (userBudgets.length === 0) {
      return res.json([]);
    }

    const [monthTxs, cardInsts, alertsList] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.type, 'expense'),
            gte(transactions.competenceDate, `${month}-01`),
            lte(transactions.competenceDate, `${month}-31`)
          )
        ),
      db
        .select()
        .from(creditCardInstallments)
        .where(
          and(
            eq(creditCardInstallments.userId, userId),
            gte(creditCardInstallments.purchaseDate, `${month}-01`),
            lte(creditCardInstallments.purchaseDate, `${month}-31`)
          )
        ),
      db
        .select()
        .from(budgetAlerts)
        .where(
          and(
            eq(budgetAlerts.userId, userId),
            inArray(
              budgetAlerts.budgetId,
              userBudgets.map((b) => b.id)
            )
          )
        )
        .orderBy(desc(budgetAlerts.triggeredAt)),
    ]);

    const enriched = userBudgets.map((b) => {
      const spentCents = computeBudgetSpent(b, monthTxs, cardInsts);
      const thresholds = parseAlertThresholds(b.alertThresholds);
      const status = evaluateBudgetStatus(b.limitCents, spentCents, thresholds);
      const alerts = alertsList.filter((a) => a.budgetId === b.id);
      const latestAlert = alerts[0] || null;
      const hasUnacknowledgedAlert = alerts.some((a) => !a.acknowledged);

      return {
        ...b,
        spentCents,
        thresholds,
        ...status,
        alerts,
        latestAlert,
        hasUnacknowledgedAlert,
      };
    });

    return res.json(enriched);
  } catch (error) {
    console.error('Get budgets error:', error);
    return res.status(500).json({ error: 'Erro ao carregar orçamentos.' });
  }
});

planningRegistryRouter.post('/budgets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
    const limitCents = Math.round(Number(req.body?.limitCents || 0));
    if (limitCents <= 0) return res.status(400).json({ error: 'Informe um limite maior que zero.' });

    const thresholds = Array.isArray(req.body?.alertThresholds)
      ? Array.from(
          new Set<number>(
            (req.body.alertThresholds as unknown[])
              .map(Number)
              .filter((t) => Number.isFinite(t) && t > 0 && t <= 200)
          )
        ).sort((a, b) => a - b)
      : [50, 70, 80, 100];

    const [created] = await db
      .insert(budgets)
      .values({
        userId,
        month,
        categoryId: req.body?.categoryId ? Number(req.body.categoryId) : null,
        subcategoryId: req.body?.subcategoryId ? Number(req.body.subcategoryId) : null,
        costCenterId: req.body?.costCenterId ? Number(req.body.costCenterId) : null,
        limitCents,
        alertThresholds: JSON.stringify(thresholds),
      })
      .returning();

    await syncBudgetAlertsForUserMonth(userId, month);
    emitUserEvent(userId, 'budget:updated', { id: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create budget error:', error);
    return res.status(500).json({ error: 'Erro ao criar orçamento.' });
  }
});

planningRegistryRouter.patch('/budgets/bulk-alerts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
    const thresholds = Array.isArray(req.body?.alertThresholds)
      ? Array.from(
          new Set<number>(
            (req.body.alertThresholds as unknown[])
              .map(Number)
              .filter((t) => Number.isFinite(t) && t > 0 && t <= 200)
          )
        ).sort((a, b) => a - b)
      : [];

    const updated = await db
      .update(budgets)
      .set({ alertThresholds: JSON.stringify(thresholds) })
      .where(and(eq(budgets.userId, userId), eq(budgets.month, month)))
      .returning();

    await syncBudgetAlertsForUserMonth(userId, month);
    emitUserEvent(userId, 'budget:updated', { month, count: updated.length });
    return res.json({ updatedCount: updated.length, thresholds });
  } catch (error) {
    console.error('Bulk update budget alerts error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar configurações de alertas.' });
  }
});

planningRegistryRouter.post('/budgets/:id/acknowledge', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Orçamento inválido.' });
    }

    await db
      .update(budgetAlerts)
      .set({ acknowledged: true })
      .where(and(eq(budgetAlerts.budgetId, id), eq(budgetAlerts.userId, userId)));

    await db
      .update(notifications)
      .set({ isRead: true })
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.referenceType, 'budget'),
          eq(notifications.referenceId, id)
        )
      );

    emitUserEvent(userId, 'budget:updated', { id, acknowledged: true });
    return res.json({ success: true });
  } catch (error) {
    console.error('Acknowledge budget alert error:', error);
    return res.status(500).json({ error: 'Erro ao confirmar alerta de orçamento.' });
  }
});

planningRegistryRouter.patch('/budgets/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.categoryId !== undefined) {
      updates.categoryId = req.body.categoryId ? Number(req.body.categoryId) : null;
    }
    if (req.body?.limitCents !== undefined) {
      const parsedLimit = Math.round(Number(req.body.limitCents));
      if (parsedLimit <= 0) return res.status(400).json({ error: 'Informe um limite maior que zero.' });
      updates.limitCents = parsedLimit;
    }
    if (Array.isArray(req.body?.alertThresholds)) {
      const sanitized = Array.from(
        new Set<number>(
          (req.body.alertThresholds as unknown[])
            .map(Number)
            .filter((t) => Number.isFinite(t) && t > 0 && t <= 200)
        )
      ).sort((a, b) => a - b);
      updates.alertThresholds = JSON.stringify(sanitized);
    }
    const [updated] = await db
      .update(budgets)
      .set(updates)
      .where(and(eq(budgets.id, id), eq(budgets.userId, userId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Orçamento não encontrado.' });

    await syncBudgetAlertsForUserMonth(userId, updated.month);
    emitUserEvent(userId, 'budget:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update budget error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar orçamento.' });
  }
});

planningRegistryRouter.delete('/budgets/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db.delete(budgets).where(and(eq(budgets.id, Number(req.params.id)), eq(budgets.userId, userId)));
    emitUserEvent(userId, 'budget:updated', {});
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete budget error:', error);
    return res.status(500).json({ error: 'Erro ao excluir orçamento.' });
  }
});

planningRegistryRouter.post('/budgets/ai-suggestions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const rawMonth = String(req.body?.month || new Date().toISOString().slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(rawMonth)) {
      return res.status(400).json({ error: 'Mês de referência inválido (use AAAA-MM).' });
    }
    const rawMode = String(req.body?.goalMode || 'balanced');
    const goalMode: BudgetGoalMode =
      rawMode === 'economy' || rawMode === 'conservative' ? rawMode : 'balanced';

    const startMonth = addMonthsToYYYYMM(rawMonth, -3);
    const startDate = `${startMonth}-01`;
    const endDate = `${rawMonth}-31`;

    const [userCategories, userTxs, userCardInsts, existingBudgets] = await Promise.all([
      db.select().from(categories).where(eq(categories.userId, userId)),
      db
        .select({
          type: transactions.type,
          categoryId: transactions.categoryId,
          amountCents: transactions.amountCents,
          competenceDate: transactions.competenceDate,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            gte(transactions.competenceDate, startDate),
            lte(transactions.competenceDate, endDate)
          )
        ),
      db
        .select({
          categoryId: creditCardInstallments.categoryId,
          amountCents: creditCardInstallments.amountCents,
          purchaseDate: creditCardInstallments.purchaseDate,
        })
        .from(creditCardInstallments)
        .where(
          and(
            eq(creditCardInstallments.userId, userId),
            gte(creditCardInstallments.purchaseDate, startDate),
            lte(creditCardInstallments.purchaseDate, endDate)
          )
        ),
      db
        .select({
          id: budgets.id,
          categoryId: budgets.categoryId,
          limitCents: budgets.limitCents,
        })
        .from(budgets)
        .where(and(eq(budgets.userId, userId), eq(budgets.month, rawMonth))),
    ]);

    const summary = aggregateThreeMonthSpendingHistory({
      targetMonth: rawMonth,
      categories: userCategories,
      transactions: userTxs,
      cardInstallments: userCardInsts,
      existingBudgets,
    });

    if (!summary.hasSpendingData) {
      return res.status(400).json({
        error:
          'Ainda não há histórico de despesas nos últimos 3 meses para analisar. Registre despesas ou compras no cartão primeiro.',
      });
    }

    const aiAnalysis = await generateGeminiBudgetSuggestions({
      targetMonth: rawMonth,
      analyzedMonths: summary.analyzedMonths,
      goalMode,
      avgMonthlyIncomeCents: summary.avgMonthlyIncomeCents,
      avgMonthlySpentCents: summary.avgMonthlySpentCents,
      uncategorized3MonthsCents: summary.uncategorized3MonthsCents,
      categoryStats: summary.categoryStats,
    });

    return res.json({
      month: rawMonth,
      goalMode,
      analyzedMonths: summary.analyzedMonths,
      total3MonthsSpentCents: summary.total3MonthsSpentCents,
      avgMonthlySpentCents: summary.avgMonthlySpentCents,
      avgMonthlyIncomeCents: summary.avgMonthlyIncomeCents,
      uncategorized3MonthsCents: summary.uncategorized3MonthsCents,
      overallSummary: aiAnalysis.overallSummary,
      suggestions: aiAnalysis.suggestions,
    });
  } catch (error) {
    if (error instanceof GeminiSuggestionError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('AI budget suggestions error:', error);
    return res.status(500).json({ error: 'Erro ao gerar sugestões de orçamento.' });
  }
});

planningRegistryRouter.post('/budgets/apply-suggestions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'Mês de referência inválido.' });
    }

    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    const defaultThresholds = Array.isArray(req.body?.alertThresholds)
      ? Array.from(
          new Set<number>(
            (req.body.alertThresholds as unknown[])
              .map(Number)
              .filter((t) => Number.isFinite(t) && t > 0 && t <= 200)
          )
        ).sort((a, b) => a - b)
      : [50, 70, 80, 100];

    const validItems = rawItems
      .map((item: Record<string, unknown>) => ({
        categoryId: Number(item?.categoryId),
        limitCents: Math.round(Number(item?.limitCents || 0)),
      }))
      .filter((i: { categoryId: number; limitCents: number }) => Number.isInteger(i.categoryId) && i.categoryId > 0 && i.limitCents > 0);

    if (validItems.length === 0) {
      return res.status(400).json({ error: 'Selecione ao menos uma categoria com limite válido.' });
    }

    // Verify categories belong to user
    const userCats = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.userId, userId), eq(categories.type, 'expense')));
    const allowedCatIds = new Set(userCats.map((c) => c.id));

    const existing = await db
      .select()
      .from(budgets)
      .where(and(eq(budgets.userId, userId), eq(budgets.month, month)));
    const existingByCat = new Map<number, typeof budgets.$inferSelect>();
    for (const b of existing) {
      if (b.categoryId !== null && !existingByCat.has(b.categoryId)) {
        existingByCat.set(b.categoryId, b);
      }
    }

    let createdCount = 0;
    let updatedCount = 0;

    for (const item of validItems) {
      if (!allowedCatIds.has(item.categoryId)) continue;
      const found = existingByCat.get(item.categoryId);
      if (found) {
        await db
          .update(budgets)
          .set({ limitCents: item.limitCents })
          .where(and(eq(budgets.id, found.id), eq(budgets.userId, userId)));
        updatedCount++;
      } else {
        await db.insert(budgets).values({
          userId,
          month,
          categoryId: item.categoryId,
          limitCents: item.limitCents,
          alertThresholds: JSON.stringify(defaultThresholds),
        });
        createdCount++;
      }
    }

    await syncBudgetAlertsForUserMonth(userId, month);
    emitUserEvent(userId, 'budget:updated', { month, createdCount, updatedCount });
    return res.json({ createdCount, updatedCount });
  } catch (error) {
    console.error('Apply budget suggestions error:', error);
    return res.status(500).json({ error: 'Erro ao aplicar sugestões de orçamento.' });
  }
});

// ===== GOALS =====
planningRegistryRouter.get('/goals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const userGoals = await db.select().from(goals).where(eq(goals.userId, userId));
    const contribs = await db
      .select()
      .from(goalContributions)
      .where(eq(goalContributions.userId, userId))
      .orderBy(desc(goalContributions.contributionDate));

    const enriched = userGoals.map((g) => {
      const myContribs = contribs.filter((c) => c.goalId === g.id);
      const progressPercent = g.targetAmountCents > 0
        ? Math.min(100, Number(((g.currentAmountCents / g.targetAmountCents) * 100).toFixed(1)))
        : 0;
      return {
        ...g,
        progressPercent,
        contributions: myContribs,
      };
    });
    return res.json(enriched);
  } catch (error) {
    console.error('Get goals error:', error);
    return res.status(500).json({ error: 'Erro ao carregar metas.' });
  }
});

planningRegistryRouter.post('/goals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    const targetAmountCents = Math.round(Number(req.body?.targetAmountCents || 0));
    const currentAmountCents = Math.round(Number(req.body?.currentAmountCents || 0));
    const targetDate = String(req.body?.targetDate || new Date().toISOString().slice(0, 10));

    if (!name || targetAmountCents <= 0) {
      return res.status(400).json({ error: 'Informe o nome da meta e valor desejado maior que zero.' });
    }

    const [created] = await db
      .insert(goals)
      .values({
        userId,
        name,
        targetAmountCents,
        currentAmountCents,
        targetDate,
        description: req.body?.description ? String(req.body.description) : null,
        categoryId: req.body?.categoryId ? Number(req.body.categoryId) : null,
        color: String(req.body?.color || '#D6B45B'),
        status: currentAmountCents >= targetAmountCents ? 'completed' : 'active',
      })
      .returning();

    emitUserEvent(userId, 'goal:updated', { id: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create goal error:', error);
    return res.status(500).json({ error: 'Erro ao criar meta financeira.' });
  }
});

planningRegistryRouter.patch('/goals/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim();
    if (req.body?.targetAmountCents !== undefined) updates.targetAmountCents = Math.round(Number(req.body.targetAmountCents));
    if (req.body?.targetDate !== undefined) updates.targetDate = String(req.body.targetDate);
    if (req.body?.description !== undefined) updates.description = req.body.description ? String(req.body.description) : null;
    if (req.body?.status !== undefined) updates.status = String(req.body.status);

    const [updated] = await db
      .update(goals)
      .set(updates)
      .where(and(eq(goals.id, id), eq(goals.userId, userId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Meta não encontrada.' });
    emitUserEvent(userId, 'goal:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update goal error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar meta.' });
  }
});

planningRegistryRouter.post('/goals/:id/contribute', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const goalId = Number(req.params.id);
    const amountCents = Math.round(Number(req.body?.amountCents || 0));
    const contributionDate = String(req.body?.contributionDate || new Date().toISOString().slice(0, 10));
    const accountId = req.body?.accountId ? Number(req.body.accountId) : null;
    const notes = req.body?.notes ? String(req.body.notes) : null;

    if (amountCents <= 0) return res.status(400).json({ error: 'O aporte deve ser maior que zero.' });

    const [goal] = await db
      .select()
      .from(goals)
      .where(and(eq(goals.id, goalId), eq(goals.userId, userId)))
      .limit(1);
    if (!goal) return res.status(404).json({ error: 'Meta não encontrada.' });

    const newTotal = goal.currentAmountCents + amountCents;
    const newStatus = newTotal >= goal.targetAmountCents ? 'completed' : goal.status;

    const result = await db.transaction(async (tx) => {
      const [contrib] = await tx
        .insert(goalContributions)
        .values({
          userId,
          goalId,
          accountId,
          amountCents,
          contributionDate,
          notes,
        })
        .returning();

      const [updated] = await tx
        .update(goals)
        .set({ currentAmountCents: newTotal, status: newStatus })
        .where(eq(goals.id, goalId))
        .returning();

      return { goal: updated, contribution: contrib };
    });

    emitUserEvent(userId, 'goal:updated', { id: goalId });
    return res.status(201).json(result);
  } catch (error) {
    console.error('Goal contribution error:', error);
    return res.status(500).json({ error: 'Erro ao registrar aporte.' });
  }
});

planningRegistryRouter.delete('/goals/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db.delete(goals).where(and(eq(goals.id, Number(req.params.id)), eq(goals.userId, userId)));
    emitUserEvent(userId, 'goal:updated', {});
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete goal error:', error);
    return res.status(500).json({ error: 'Erro ao excluir meta.' });
  }
});

// ===== PATRIMONY (ASSETS & LIABILITIES) =====
planningRegistryRouter.get('/patrimony', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const userAssets = await db.select().from(assets).where(eq(assets.userId, userId));
    const userLiabilities = await db.select().from(liabilities).where(eq(liabilities.userId, userId));
    const userAccounts = await db.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.isArchived, false)));
    const userTxs = await db.select().from(transactions).where(eq(transactions.userId, userId));

    let bankBalancesCents = 0;
    for (const acc of userAccounts) {
      const accTxs = userTxs.filter((t) => t.accountId === acc.id);
      const { currentBalanceCents } = computeAccountBalances(acc.initialBalanceCents, accTxs);
      bankBalancesCents += currentBalanceCents;
    }

    const totalAssetsCents = userAssets.reduce((s, a) => s + a.currentValueCents, 0) + bankBalancesCents;
    const totalLiabilitiesCents = userLiabilities.reduce((s, l) => s + l.totalBalanceCents, 0);
    const netWorthCents = totalAssetsCents - totalLiabilitiesCents;

    return res.json({
      assets: userAssets,
      liabilities: userLiabilities,
      bankBalancesCents,
      totalAssetsCents,
      totalLiabilitiesCents,
      netWorthCents,
    });
  } catch (error) {
    console.error('Get patrimony error:', error);
    return res.status(500).json({ error: 'Erro ao carregar patrimônio.' });
  }
});

planningRegistryRouter.post('/assets', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    const currentValueCents = Math.round(Number(req.body?.currentValueCents || 0));
    if (!name || currentValueCents < 0) return res.status(400).json({ error: 'Dados de ativo inválidos.' });

    const [created] = await db
      .insert(assets)
      .values({
        userId,
        name,
        assetType: String(req.body?.assetType || 'investimento'),
        currentValueCents,
        acquisitionDate: req.body?.acquisitionDate ? String(req.body.acquisitionDate) : null,
        notes: req.body?.notes ? String(req.body.notes) : null,
      })
      .returning();
    emitUserEvent(userId, 'patrimony:updated', {});
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create asset error:', error);
    return res.status(500).json({ error: 'Erro ao registrar ativo.' });
  }
});

planningRegistryRouter.delete('/assets/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db.delete(assets).where(and(eq(assets.id, Number(req.params.id)), eq(assets.userId, userId)));
    emitUserEvent(userId, 'patrimony:updated', {});
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete asset error:', error);
    return res.status(500).json({ error: 'Erro ao excluir ativo.' });
  }
});

planningRegistryRouter.post('/liabilities', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    const totalBalanceCents = Math.round(Number(req.body?.totalBalanceCents || 0));
    if (!name || totalBalanceCents < 0) return res.status(400).json({ error: 'Dados de passivo inválidos.' });

    const [created] = await db
      .insert(liabilities)
      .values({
        userId,
        name,
        liabilityType: String(req.body?.liabilityType || 'financiamento'),
        totalBalanceCents,
        interestRate: req.body?.interestRate ? String(req.body.interestRate) : null,
        dueDate: req.body?.dueDate ? String(req.body.dueDate) : null,
        notes: req.body?.notes ? String(req.body.notes) : null,
      })
      .returning();
    emitUserEvent(userId, 'patrimony:updated', {});
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create liability error:', error);
    return res.status(500).json({ error: 'Erro ao registrar passivo.' });
  }
});

planningRegistryRouter.delete('/liabilities/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db.delete(liabilities).where(and(eq(liabilities.id, Number(req.params.id)), eq(liabilities.userId, userId)));
    emitUserEvent(userId, 'patrimony:updated', {});
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete liability error:', error);
    return res.status(500).json({ error: 'Erro ao excluir passivo.' });
  }
});

// ===== CATEGORIES & SUBCATEGORIES =====
planningRegistryRouter.get('/categories', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const cats = await db.select().from(categories).where(eq(categories.userId, userId));
    const subs = await db.select().from(subcategories).where(eq(subcategories.userId, userId));
    return res.json(
      sortCategoriesAlphabetical(
        cats.map((c) => ({
          ...c,
          subcategories: subs.filter((s) => s.categoryId === c.id),
        }))
      )
    );
  } catch (error) {
    console.error('Get categories error:', error);
    return res.status(500).json({ error: 'Erro ao carregar categorias.' });
  }
});

planningRegistryRouter.post('/categories', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const name = String(req.body?.name || '').trim();
    const type = req.body?.type === 'income' ? 'income' : 'expense';
    if (!name) return res.status(400).json({ error: 'Informe o nome da categoria.' });

    const [created] = await db
      .insert(categories)
      .values({
        userId,
        name,
        type,
        color: String(req.body?.color || '#142B35'),
        icon: String(req.body?.icon || 'tag'),
      })
      .returning();
    emitUserEvent(userId, 'category:updated', { id: created.id });
    return res.status(201).json({ ...created, subcategories: [] });
  } catch (error) {
    console.error('Create category error:', error);
    return res.status(500).json({ error: 'Erro ao criar categoria.' });
  }
});

planningRegistryRouter.patch('/categories/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.name !== undefined) {
      const trimmed = String(req.body.name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Informe o nome da categoria.' });
      updates.name = trimmed;
    }
    if (req.body?.type === 'income' || req.body?.type === 'expense') {
      updates.type = req.body.type;
    }
    if (req.body?.color) updates.color = String(req.body.color);
    if (req.body?.icon) updates.icon = String(req.body.icon);
    const [updated] = await db
      .update(categories)
      .set(updates)
      .where(and(eq(categories.id, id), eq(categories.userId, userId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Categoria não encontrada.' });
    emitUserEvent(userId, 'category:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update category error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar categoria.' });
  }
});

planningRegistryRouter.delete('/categories/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(categories).where(and(eq(categories.id, id), eq(categories.userId, userId)));
    emitUserEvent(userId, 'category:updated', { id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete category error:', error);
    return res.status(500).json({ error: 'Erro ao excluir categoria.' });
  }
});

planningRegistryRouter.post('/subcategories', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const categoryId = Number(req.body?.categoryId);
    const name = String(req.body?.name || '').trim();
    if (!name || !categoryId) return res.status(400).json({ error: 'Dados inválidos.' });
    const [created] = await db
      .insert(subcategories)
      .values({ userId, categoryId, name })
      .returning();
    emitUserEvent(userId, 'subcategory:updated', { id: created.id, categoryId });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create subcategory error:', error);
    return res.status(500).json({ error: 'Erro ao criar subcategoria.' });
  }
});

planningRegistryRouter.patch('/subcategories/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const updates: Record<string, unknown> = {};
    if (req.body?.name !== undefined) {
      const trimmed = String(req.body.name).trim();
      if (!trimmed) return res.status(400).json({ error: 'Informe o nome da subcategoria.' });
      updates.name = trimmed;
    }
    if (req.body?.categoryId !== undefined) {
      const nextCatId = Number(req.body.categoryId);
      if (!nextCatId) return res.status(400).json({ error: 'Categoria inválida.' });
      const [catOwned] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, nextCatId), eq(categories.userId, userId)))
        .limit(1);
      if (!catOwned) return res.status(404).json({ error: 'Categoria não encontrada.' });
      updates.categoryId = nextCatId;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'Nenhum campo para atualizar.' });
    }
    const [updated] = await db
      .update(subcategories)
      .set(updates)
      .where(and(eq(subcategories.id, id), eq(subcategories.userId, userId)))
      .returning();
    if (!updated) return res.status(404).json({ error: 'Subcategoria não encontrada.' });
    emitUserEvent(userId, 'subcategory:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update subcategory error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar subcategoria.' });
  }
});

planningRegistryRouter.delete('/subcategories/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    await db.delete(subcategories).where(and(eq(subcategories.id, id), eq(subcategories.userId, userId)));
    emitUserEvent(userId, 'subcategory:updated', { id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete subcategory error:', error);
    return res.status(500).json({ error: 'Erro ao excluir subcategoria.' });
  }
});

// ===== COST CENTERS =====
planningRegistryRouter.get('/cost-centers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const list = await db.select().from(costCenters).where(eq(costCenters.userId, req.authUser!.id));
    return res.json(list);
  } catch (error) {
    console.error('Get cost centers error:', error);
    return res.status(500).json({ error: 'Erro ao carregar centros de custo.' });
  }
});

planningRegistryRouter.post('/cost-centers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Informe o nome do centro de custo.' });
    const [created] = await db
      .insert(costCenters)
      .values({
        userId: req.authUser!.id,
        name,
        description: req.body?.description ? String(req.body.description) : null,
        color: String(req.body?.color || '#D6B45B'),
      })
      .returning();
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create cost center error:', error);
    return res.status(500).json({ error: 'Erro ao criar centro de custo.' });
  }
});

planningRegistryRouter.delete('/cost-centers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db.delete(costCenters).where(and(eq(costCenters.id, Number(req.params.id)), eq(costCenters.userId, req.authUser!.id)));
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete cost center error:', error);
    return res.status(500).json({ error: 'Erro ao excluir centro de custo.' });
  }
});

// ===== PAYMENT METHODS =====
planningRegistryRouter.get('/payment-methods', requireAuth, async (req: AuthRequest, res) => {
  try {
    const list = await db.select().from(paymentMethods).where(eq(paymentMethods.userId, req.authUser!.id));
    return res.json(list);
  } catch (error) {
    console.error('Get payment methods error:', error);
    return res.status(500).json({ error: 'Erro ao carregar formas de pagamento.' });
  }
});

planningRegistryRouter.post('/payment-methods', requireAuth, async (req: AuthRequest, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Informe o nome da forma de pagamento.' });
    const [created] = await db
      .insert(paymentMethods)
      .values({
        userId: req.authUser!.id,
        name,
        type: String(req.body?.type || 'other'),
        icon: String(req.body?.icon || 'wallet'),
        isDefault: false,
      })
      .returning();
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create payment method error:', error);
    return res.status(500).json({ error: 'Erro ao criar forma de pagamento.' });
  }
});

planningRegistryRouter.delete('/payment-methods/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db.delete(paymentMethods).where(and(eq(paymentMethods.id, Number(req.params.id)), eq(paymentMethods.userId, req.authUser!.id)));
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete payment method error:', error);
    return res.status(500).json({ error: 'Erro ao excluir forma de pagamento.' });
  }
});

// ===== CONTACTS =====
planningRegistryRouter.get('/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const list = await db.select().from(contacts).where(eq(contacts.userId, req.authUser!.id));
    return res.json(sortByNameAlphabetical(list));
  } catch (error) {
    console.error('Get contacts error:', error);
    return res.status(500).json({ error: 'Erro ao carregar contatos.' });
  }
});

planningRegistryRouter.post('/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const cpf = req.body?.cpf ? String(req.body.cpf).trim() : null;
    const cnpj = req.body?.cnpj ? String(req.body.cnpj).trim() : null;

    if (!name) return res.status(400).json({ error: 'Informe o nome do contato.' });
    if (cpf && !validateCPF(cpf)) return res.status(400).json({ error: 'CPF inválido.' });
    if (cnpj && !validateCNPJ(cnpj)) return res.status(400).json({ error: 'CNPJ inválido.' });

    const [created] = await db
      .insert(contacts)
      .values({
        userId: req.authUser!.id,
        name,
        type: String(req.body?.type || 'both'),
        cpf,
        cnpj,
        email: req.body?.email ? String(req.body.email).trim() : null,
        phone: req.body?.phone ? String(req.body.phone).trim() : null,
        address: req.body?.address ? String(req.body.address).trim() : null,
        notes: req.body?.notes ? String(req.body.notes).trim() : null,
      })
      .returning();

    emitUserEvent(req.authUser!.id, 'contact:updated', { id: created.id });
    return res.status(201).json(created);
  } catch (error) {
    console.error('Create contact error:', error);
    return res.status(500).json({ error: 'Erro ao criar contato.' });
  }
});

planningRegistryRouter.post('/contacts/lookup-cnpj', requireAuth, async (req, res) => {
  try {
    const rawCnpj = String(req.body?.cnpj || '').replace(/\D/g, '');
    if (!validateCNPJ(rawCnpj)) {
      return res.status(400).json({ error: 'CNPJ inválido.' });
    }
    const response = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${rawCnpj}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      return res.status(404).json({ error: 'CNPJ não encontrado na base pública no momento.' });
    }
    const data = (await response.json()) as Record<string, unknown>;
    return res.json({
      name: data.nome_fantasia || data.razao_social || '',
      razaoSocial: data.razao_social || '',
      email: data.email || '',
      phone: data.ddd_telefone_1 || '',
      address: [data.logradouro, data.numero, data.bairro, data.municipio, data.uf].filter(Boolean).join(', '),
    });
  } catch (error) {
    console.error('CNPJ lookup error:', error);
    return res.status(503).json({ error: 'Consulta pública de CNPJ indisponível no momento.' });
  }
});

planningRegistryRouter.post('/contacts/import', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const rows = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    if (rows.length === 0) return res.status(400).json({ error: 'Nenhum contato para importar.' });

    const validRows = rows
      .filter((r: Record<string, unknown>) => String(r?.name || '').trim().length > 0)
      .slice(0, 500)
      .map((r: Record<string, unknown>) => ({
        userId,
        name: String(r.name).trim(),
        type: String(r.type || 'both'),
        cpf: r.cpf ? String(r.cpf).trim() : null,
        cnpj: r.cnpj ? String(r.cnpj).trim() : null,
        email: r.email ? String(r.email).trim() : null,
        phone: r.phone ? String(r.phone).trim() : null,
        address: r.address ? String(r.address).trim() : null,
        notes: r.notes ? String(r.notes).trim() : null,
      }));

    if (validRows.length === 0) return res.status(400).json({ error: 'Nenhum contato válido encontrado.' });

    const inserted = await db.insert(contacts).values(validRows).returning();
    emitUserEvent(userId, 'contact:updated', { importedCount: inserted.length });
    return res.status(201).json({ importedCount: inserted.length, contacts: sortByNameAlphabetical(inserted) });
  } catch (error) {
    console.error('Import contacts error:', error);
    return res.status(500).json({ error: 'Erro ao importar contatos.' });
  }
});

planningRegistryRouter.patch('/contacts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Identificador de contato inválido.' });
    }

    const name = String(req.body?.name || '').trim();
    const rawType = String(req.body?.type || 'both');
    const type = rawType === 'client' || rawType === 'supplier' || rawType === 'both' ? rawType : 'both';
    const cpf = req.body?.cpf ? String(req.body.cpf).trim() : null;
    const cnpj = req.body?.cnpj ? String(req.body.cnpj).trim() : null;

    if (!name) return res.status(400).json({ error: 'Informe o nome do contato.' });
    if (cpf && !validateCPF(cpf)) return res.status(400).json({ error: 'CPF inválido.' });
    if (cnpj && !validateCNPJ(cnpj)) return res.status(400).json({ error: 'CNPJ inválido.' });

    const [updated] = await db
      .update(contacts)
      .set({
        name,
        type,
        cpf,
        cnpj,
        email: req.body?.email ? String(req.body.email).trim() : null,
        phone: req.body?.phone ? String(req.body.phone).trim() : null,
        address: req.body?.address ? String(req.body.address).trim() : null,
        notes: req.body?.notes ? String(req.body.notes).trim() : null,
      })
      .where(and(eq(contacts.id, id), eq(contacts.userId, req.authUser!.id)))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: 'Contato não encontrado.' });
    }

    emitUserEvent(req.authUser!.id, 'contact:updated', { id });
    return res.json(updated);
  } catch (error) {
    console.error('Update contact error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar contato.' });
  }
});

planningRegistryRouter.delete('/contacts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.delete(contacts).where(and(eq(contacts.id, id), eq(contacts.userId, req.authUser!.id)));
    emitUserEvent(req.authUser!.id, 'contact:updated', { id });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete contact error:', error);
    return res.status(500).json({ error: 'Erro ao excluir contato.' });
  }
});
