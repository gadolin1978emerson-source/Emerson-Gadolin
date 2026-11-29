import { describe, expect, it } from 'vitest';
import {
  addMonthsToYYYYMM,
  aggregateThreeMonthSpendingHistory,
  centsToBRL,
  computeAccountBalances,
  computeInvoiceDates,
  computeInvoiceMonth,
  computeOpenPayablesAndReceivablesSummary,
  computePercentageDelta,
  computePeriodTotals,
  evaluateBudgetStatus,
  parseBRLToCents,
  splitInstallments,
  validateCNPJ,
  validateCPF,
} from '../server/financeRules.ts';

describe('financeRules — valores monetários e documentos brasileiros', () => {
  it('formata e faz parse de valores em BRL com precisão em centavos', () => {
    expect(parseBRLToCents('1.234,56')).toBe(123456);
    expect(parseBRLToCents('R$ 500,00')).toBe(50000);
    expect(parseBRLToCents(19.99)).toBe(1999);
    expect(parseBRLToCents('')).toBe(0);
    expect(centsToBRL(123456)).toContain('1.234,56');
  });

  it('valida CPF válido e rejeita CPFs inválidos ou repetidos', () => {
    expect(validateCPF('52998224725')).toBe(true);
    expect(validateCPF('529.982.247-25')).toBe(true);
    expect(validateCPF('111.111.111-11')).toBe(false);
    expect(validateCPF('52998224726')).toBe(false);
    expect(validateCPF('123')).toBe(false);
  });

  it('valida CNPJ válido e rejeita CNPJs inválidos ou repetidos', () => {
    expect(validateCNPJ('11222333000181')).toBe(true);
    expect(validateCNPJ('11.222.333/0001-81')).toBe(true);
    expect(validateCNPJ('00.000.000/0000-00')).toBe(false);
    expect(validateCNPJ('11222333000182')).toBe(false);
  });
});

describe('financeRules — cartões de crédito, faturas e parcelamentos', () => {
  it('determina o mês da fatura conforme o dia de fechamento', () => {
    // Compra antes do fechamento (dia 10): entra no mesmo mês
    expect(computeInvoiceMonth('2025-05-09', 10)).toBe('2025-05');
    // Compra no dia do fechamento ou depois: vai para o próximo mês
    expect(computeInvoiceMonth('2025-05-10', 10)).toBe('2025-06');
    expect(computeInvoiceMonth('2025-12-20', 15)).toBe('2026-01');
  });

  it('calcula datas de fechamento e vencimento com ajuste de dias em fevereiro', () => {
    const dates = computeInvoiceDates('2025-02', 30, 5);
    expect(dates.closingDate).toBe('2025-02-28');
    expect(dates.dueDate).toBe('2025-03-05');
    expect(addMonthsToYYYYMM('2025-11', 2)).toBe('2026-01');
  });

  it('divide parcelamentos em centavos exatos sem perda de arredondamento', () => {
    const parts = splitInstallments(10000, 3); // R$ 100,00 em 3x
    expect(parts).toEqual([3334, 3333, 3333]);
    expect(parts.reduce((acc, v) => acc + v, 0)).toBe(10000);

    const single = splitInstallments(4590, 1);
    expect(single).toEqual([4590]);
  });
});

describe('financeRules — saldos, transferências e orçamentos', () => {
  it('calcula saldo atual (efetivado) e saldo previsto separadamente', () => {
    const balances = computeAccountBalances(100000, [
      { type: 'income', amountCents: 50000, isSettled: true },
      { type: 'expense', amountCents: 20000, isSettled: true },
      { type: 'expense', amountCents: 15000, isSettled: false },
      { type: 'transfer_out', amountCents: 10000, isSettled: true },
      { type: 'transfer_in', amountCents: 5000, isSettled: false },
    ]);

    // Atual: 1000 + 500 - 200 - 100 = 1200 (120000 cents)
    expect(balances.currentBalanceCents).toBe(120000);
    // Previsto: 1200 - 150 + 50 = 1100 (110000 cents)
    expect(balances.projectedBalanceCents).toBe(110000);
  });

  it('nunca contabiliza transferências como receita ou despesa do período', () => {
    const totals = computePeriodTotals([
      { type: 'income', amountCents: 300000, isSettled: true },
      { type: 'expense', amountCents: 80000, isSettled: true },
      { type: 'invoice_payment', amountCents: 40000, isSettled: true },
      { type: 'transfer_out', amountCents: 100000, isSettled: true },
      { type: 'transfer_in', amountCents: 100000, isSettled: true },
      { type: 'expense', amountCents: 20000, isSettled: false },
    ]);

    expect(totals.incomeSettledCents).toBe(300000);
    expect(totals.expenseSettledCents).toBe(120000);
    expect(totals.expenseProjectedCents).toBe(140000);
    expect(totals.netSettledCents).toBe(180000);
  });

  it('avalia corretamente limites de orçamento e alertas (50%, 70%, 80%, 100%)', () => {
    const warn = evaluateBudgetStatus(100000, 85000, [50, 70, 80, 100]);
    expect(warn.percentUsed).toBe(85);
    expect(warn.isWarning).toBe(true);
    expect(warn.isExceeded).toBe(false);
    expect(warn.highestCrossed).toBe(80);

    const exceeded = evaluateBudgetStatus(100000, 110000, [50, 70, 80, 100]);
    expect(exceeded.isExceeded).toBe(true);
    expect(exceeded.remainingCents).toBe(-10000);
    expect(exceeded.highestCrossed).toBe(100);
    expect(exceeded.alertLevel).toBe('exceeded');

    // Gatilho personalizado (ex: 75%)
    const customWarn = evaluateBudgetStatus(100000, 76000, [50, 75, 100]);
    expect(customWarn.warningThreshold).toBe(75);
    expect(customWarn.isWarning).toBe(true);
    expect(customWarn.alertLevel).toBe('warning');

    // Alertas desativados ([]) não disparam warning mesmo acima de 80%
    const disabledAlerts = evaluateBudgetStatus(100000, 85000, []);
    expect(disabledAlerts.alertsEnabled).toBe(false);
    expect(disabledAlerts.isWarning).toBe(false);
    expect(disabledAlerts.highestCrossed).toBeNull();
    expect(disabledAlerts.alertLevel).toBe('ok');

    expect(computePercentageDelta(150, 100)).toBe(50);
    expect(computePercentageDelta(0, 0)).toBe(0);
    expect(computePercentageDelta(100, 0)).toBeNull();
  });

  it('soma corretamente contas a pagar e a receber em aberto de múltiplas fontes sem dupla contagem no saldo projetado', () => {
    const accountBalances = computeAccountBalances(100000, [
      { type: 'income', amountCents: 20000, isSettled: true },
      { type: 'expense', amountCents: 10000, isSettled: false },
      { type: 'income', amountCents: 30000, isSettled: false },
      { type: 'transfer_out', amountCents: 5000, isSettled: false }, // não é conta a pagar/receber
    ]);

    const openSummary = computeOpenPayablesAndReceivablesSummary({
      payables: [
        { amountCents: 50000, paidAmountCents: 10000, status: 'partial', dueDate: '2026-05-15' }, // 40000 no período
        { amountCents: 25000, paidAmountCents: 0, status: 'pending', dueDate: '2026-06-10' }, // 25000 fora do período
        { amountCents: 9000, paidAmountCents: 9000, status: 'paid', dueDate: '2026-05-05' }, // já pago
      ],
      receivables: [
        { amountCents: 80000, receivedAmountCents: 20000, status: 'partial', expectedDate: '2026-05-20' }, // 60000 no período
        { amountCents: 15000, receivedAmountCents: 0, status: 'cancelled', expectedDate: '2026-05-25' }, // cancelado
      ],
      pendingTransactions: [
        { type: 'expense', amountCents: 10000, isSettled: false, dueDate: '2026-05-12' },
        { type: 'income', amountCents: 30000, isSettled: false, dueDate: '2026-06-02' },
        { type: 'expense', amountCents: 4000, isSettled: true, dueDate: '2026-05-02' }, // já efetivada
        { type: 'transfer_out', amountCents: 5000, isSettled: false, dueDate: '2026-05-10' }, // transferência ignorada
      ],
      invoices: [
        { totalCents: 45000, paidCents: 15000, status: 'closed', dueDate: '2026-05-18' }, // 30000 no período
        { totalCents: 12000, paidCents: 12000, status: 'paid', dueDate: '2026-05-18' }, // já paga
      ],
      periodStart: '2026-05-01',
      periodEnd: '2026-05-31',
    });

    // Contas a pagar totais: 40000 + 25000 (bills) + 10000 (pending tx) + 30000 (fatura) = 105000
    expect(openSummary.accountsPayableCents).toBe(105000);
    expect(openSummary.accountsPayablePeriodCents).toBe(80000);
    expect(openSummary.accountsPayableCount).toBe(4);
    expect(openSummary.payablesBreakdown).toEqual({
      billsCents: 65000,
      pendingTxCents: 10000,
      invoicesCents: 30000,
    });

    // Contas a receber totais: 60000 (bills) + 30000 (pending tx) = 90000
    expect(openSummary.accountsReceivableCents).toBe(90000);
    expect(openSummary.accountsReceivablePeriodCents).toBe(60000);
    expect(openSummary.accountsReceivableCount).toBe(2);
    expect(openSummary.receivablesBreakdown).toEqual({
      billsCents: 60000,
      pendingTxCents: 30000,
    });

    // Identidade do saldo projetado sem contar lançamentos pendentes duas vezes:
    // current = 120000, accountBalances.projected = 120000 - 10000 + 30000 - 5000 = 135000
    // projectedExtraDeltaCents = 60000 - 65000 - 30000 = -35000
    // totalProjected = 135000 - 35000 = 100000
    // (excluindo transfer_out pendente de 5000: 120000 + 90000 - 105000 = 105000; com transfer_out = 100000)
    expect(accountBalances.currentBalanceCents).toBe(120000);
    expect(accountBalances.projectedBalanceCents + openSummary.projectedExtraDeltaCents).toBe(100000);
  });

  it('agrega corretamente o histórico de gastos dos últimos 3 meses por categoria incluindo cartão de crédito', () => {
    const result = aggregateThreeMonthSpendingHistory({
      targetMonth: '2026-11',
      categories: [
        { id: 1, name: 'Alimentação', type: 'expense' },
        { id: 2, name: 'Transporte', type: 'expense' },
        { id: 3, name: 'Salário', type: 'income' },
      ],
      transactions: [
        { type: 'income', categoryId: 3, amountCents: 600000, competenceDate: '2026-08-05' },
        { type: 'income', categoryId: 3, amountCents: 600000, competenceDate: '2026-09-05' },
        { type: 'income', categoryId: 3, amountCents: 600000, competenceDate: '2026-10-05' },
        { type: 'expense', categoryId: 1, amountCents: 80000, competenceDate: '2026-08-10' },
        { type: 'expense', categoryId: 1, amountCents: 90000, competenceDate: '2026-09-12' },
        { type: 'expense', categoryId: 1, amountCents: 100000, competenceDate: '2026-10-14' },
        { type: 'expense', categoryId: 2, amountCents: 40000, competenceDate: '2026-08-15' },
        { type: 'expense', categoryId: 2, amountCents: 20000, competenceDate: '2026-10-20' },
        { type: 'transfer_out', categoryId: null, amountCents: 150000, competenceDate: '2026-09-01' },
      ],
      cardInstallments: [
        { categoryId: 1, amountCents: 30000, purchaseDate: '2026-10-18' }, // soma em Alimentação 2026-10 (130000)
      ],
      existingBudgets: [{ id: 10, categoryId: 1, limitCents: 120000 }],
    });

    expect(result.analyzedMonths).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(result.hasSpendingData).toBe(true);
    expect(result.total3MonthsSpentCents).toBe(360000);
    expect(result.avgMonthlySpentCents).toBe(120000);
    expect(result.avgMonthlyIncomeCents).toBe(600000);

    const food = result.categoryStats.find((c) => c.categoryId === 1)!;
    expect(food.total3MonthsCents).toBe(300000);
    expect(food.average3MonthsCents).toBe(100000);
    expect(food.trend).toBe('up'); // 80000 -> 130000
    expect(food.currentLimitCents).toBe(120000);

    const transport = result.categoryStats.find((c) => c.categoryId === 2)!;
    expect(transport.total3MonthsCents).toBe(60000);
    expect(transport.activeMonthsCount).toBe(2);
    expect(transport.averageActiveMonthsCents).toBe(30000);
    expect(transport.trend).toBe('down'); // 40000 -> 20000
  });
});
