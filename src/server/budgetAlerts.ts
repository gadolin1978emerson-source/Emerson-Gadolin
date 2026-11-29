import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  budgetAlerts,
  budgets,
  categories,
  creditCardInstallments,
  notifications,
  transactions,
} from '../db/schema.ts';
import { centsToBRL, evaluateBudgetStatus } from './financeRules.ts';
import { emitUserEvent } from './realtime.ts';

export function parseAlertThresholds(raw: string | null | undefined): number[] {
  if (!raw) return [50, 70, 80, 100];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map(Number).filter((t) => Number.isFinite(t) && t > 0 && t <= 200);
    }
  } catch {
    // fallback
  }
  return [50, 70, 80, 100];
}

export function computeBudgetSpent(
  budget: { categoryId: number | null; subcategoryId: number | null; costCenterId: number | null },
  monthTxs: Array<{ categoryId: number | null; subcategoryId: number | null; costCenterId: number | null; amountCents: number }>,
  cardInsts: Array<{ categoryId: number | null; subcategoryId: number | null; costCenterId: number | null; amountCents: number }>
): number {
  const txSpent = monthTxs
    .filter((t) => {
      if (budget.categoryId && t.categoryId !== budget.categoryId) return false;
      if (budget.subcategoryId && t.subcategoryId !== budget.subcategoryId) return false;
      if (budget.costCenterId && t.costCenterId !== budget.costCenterId) return false;
      return true;
    })
    .reduce((s, t) => s + t.amountCents, 0);

  const ccSpent = cardInsts
    .filter((c) => {
      if (budget.categoryId && c.categoryId !== budget.categoryId) return false;
      if (budget.subcategoryId && c.subcategoryId !== budget.subcategoryId) return false;
      if (budget.costCenterId && c.costCenterId !== budget.costCenterId) return false;
      return true;
    })
    .reduce((s, c) => s + c.amountCents, 0);

  return txSpent + ccSpent;
}

export interface TriggeredBudgetAlertEvent {
  budgetId: number;
  categoryId: number | null;
  categoryName: string;
  month: string;
  percentUsed: number;
  thresholdPercent: number;
  spentCents: number;
  limitCents: number;
  isExceeded: boolean;
  isWarning: boolean;
}

export async function syncBudgetAlertsForUserMonth(
  userId: number,
  month: string
): Promise<TriggeredBudgetAlertEvent[]> {
  if (!month || month.length < 7) return [];
  const normalizedMonth = month.slice(0, 7);

  const userBudgets = await db
    .select()
    .from(budgets)
    .where(and(eq(budgets.userId, userId), eq(budgets.month, normalizedMonth)));

  if (userBudgets.length === 0) return [];

  const [monthTxs, cardInsts, userCats, existingAlerts] = await Promise.all([
    db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, 'expense'),
          gte(transactions.competenceDate, `${normalizedMonth}-01`),
          lte(transactions.competenceDate, `${normalizedMonth}-31`)
        )
      ),
    db
      .select()
      .from(creditCardInstallments)
      .where(
        and(
          eq(creditCardInstallments.userId, userId),
          gte(creditCardInstallments.purchaseDate, `${normalizedMonth}-01`),
          lte(creditCardInstallments.purchaseDate, `${normalizedMonth}-31`)
        )
      ),
    db.select().from(categories).where(eq(categories.userId, userId)),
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
      ),
  ]);

  const catMap = new Map(userCats.map((c) => [c.id, c.name]));
  const triggeredEvents: TriggeredBudgetAlertEvent[] = [];

  for (const b of userBudgets) {
    const thresholds = parseAlertThresholds(b.alertThresholds);
    const spentCents = computeBudgetSpent(b, monthTxs, cardInsts);
    const status = evaluateBudgetStatus(b.limitCents, spentCents, thresholds);
    const alertsForBudget = existingAlerts.filter((a) => a.budgetId === b.id);

    // Clean up obsolete alerts if spending dropped or thresholds were removed/raised
    const obsoleteIds = alertsForBudget
      .filter((a) => !status.alertsEnabled || !thresholds.includes(a.thresholdPercent) || status.percentUsed < a.thresholdPercent)
      .map((a) => a.id);

    if (obsoleteIds.length > 0) {
      await db.delete(budgetAlerts).where(inArray(budgetAlerts.id, obsoleteIds));
    }

    if (!status.alertsEnabled || status.highestCrossed === null) continue;

    const alreadyRecorded = alertsForBudget.some(
      (a) => a.thresholdPercent === status.highestCrossed && !obsoleteIds.includes(a.id)
    );

    if (!alreadyRecorded) {
      const categoryName = b.categoryId ? catMap.get(b.categoryId) || 'Categoria' : 'Orçamento Geral';
      await db.insert(budgetAlerts).values({
        userId,
        budgetId: b.id,
        thresholdPercent: status.highestCrossed,
      });

      const title =
        status.isExceeded
          ? `Limite ultrapassado: ${categoryName}`
          : `Alerta de Orçamento (${status.highestCrossed}%): ${categoryName}`;
      const message = `${categoryName} atingiu ${status.percentUsed}% (${centsToBRL(spentCents)} de ${centsToBRL(b.limitCents)}) em ${normalizedMonth}.`;

      await db.insert(notifications).values({
        userId,
        type: 'budget',
        title,
        message,
        referenceType: 'budget',
        referenceId: b.id,
      });

      const payload: TriggeredBudgetAlertEvent = {
        budgetId: b.id,
        categoryId: b.categoryId,
        categoryName,
        month: normalizedMonth,
        percentUsed: status.percentUsed,
        thresholdPercent: status.highestCrossed,
        spentCents,
        limitCents: b.limitCents,
        isExceeded: status.isExceeded,
        isWarning: status.isWarning,
      };
      triggeredEvents.push(payload);
      emitUserEvent(userId, 'budget:alert', { ...payload });
    }
  }

  return triggeredEvents;
}
