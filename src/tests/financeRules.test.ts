import { describe, expect, it } from 'vitest';
import {
  addMonthsToYYYYMM,
  aggregateThreeMonthSpendingHistory,
  buildHomeScreenReminders,
  buildOverdueAccountsOverview,
  buildUnifiedPayablesOverview,
  buildUnifiedReceivablesOverview,
  centsToBRL,
  classifyLaunchDueStatus,
  computeAccountBalances,
  computeInvoiceDates,
  computeInvoiceMonth,
  computeNextDailyDocumentNumber,
  computeOpenPayablesAndReceivablesSummary,
  computeOverdueHubPaymentsSummary,
  computePercentageDelta,
  computePeriodTotals,
  evaluateBudgetStatus,
  formatDailyDocumentNumber,
  formatDocumentDateBR,
  formatInstallmentDescriptionForScope,
  matchTransactionFillRule,
  normalizeRuleText,
  parseBRLToCents,
  planCardInstallmentDeletions,
  planCardInstallmentUpdates,
  sortByNameAlphabetical,
  sortCategoriesAlphabetical,
  splitInstallments,
  stripInstallmentSuffix,
  upsertCategorySorted,
  upsertSubcategorySorted,
  validateCNPJ,
  validateCPF,
} from '../server/financeRules.ts';
import { isDateWithinPeriod } from '../lib/api.ts';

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

describe('financeRules — regras de preenchimento automático de lançamentos', () => {
  const sampleRules = [
    {
      id: 1,
      name: 'Supermercado Extra',
      transactionType: 'expense',
      matchMode: 'contains',
      matchText: 'Supermercado Extra',
      normalizedMatchText: normalizeRuleText('Supermercado Extra'),
      categoryId: 10,
      accountId: 1,
      isActive: true,
      usageCount: 3,
    },
    {
      id: 2,
      name: 'Salário Mensal',
      transactionType: 'income',
      matchMode: 'exact',
      matchText: 'Salário',
      normalizedMatchText: normalizeRuleText('Salário'),
      categoryId: 20,
      accountId: 2,
      amountCents: 500000,
      isActive: true,
      usageCount: 5,
    },
    {
      id: 3,
      name: 'Uber Viagens',
      transactionType: 'expense',
      matchMode: 'starts_with',
      matchText: 'Uber',
      normalizedMatchText: normalizeRuleText('Uber'),
      categoryId: 11,
      accountId: 1,
      isActive: true,
      usageCount: 1,
    },
    {
      id: 4,
      name: 'Fornecedor Energia',
      transactionType: 'expense',
      matchMode: 'contains',
      matchText: 'Energia Elétrica',
      normalizedMatchText: normalizeRuleText('Energia Elétrica'),
      matchContactId: 99,
      categoryId: 12,
      accountId: 1,
      isActive: true,
      usageCount: 2,
    },
    {
      id: 5,
      name: 'Regra Pausada',
      transactionType: 'expense',
      matchMode: 'contains',
      matchText: 'Aluguel',
      normalizedMatchText: normalizeRuleText('Aluguel'),
      categoryId: 13,
      isActive: false,
      usageCount: 10,
    },
  ];

  it('encontra correspondência exata ignorando acentos e maiúsculas', () => {
    const match = matchTransactionFillRule(sampleRules, {
      type: 'income',
      description: 'salario',
    });
    expect(match?.rule.id).toBe(2);
    expect(match?.matchReason).toBe('exact');
  });

  it('não aplica regra exata para textos diferentes nem mistura receita com despesa', () => {
    const wrongText = matchTransactionFillRule(sampleRules, {
      type: 'income',
      description: 'Salário bônus',
    });
    expect(wrongText).toBeNull();

    const wrongType = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Salário',
    });
    expect(wrongType).toBeNull();
  });

  it('corresponde corretamente por prefixo (starts_with) e termo semelhante (contains / fuzzy)', () => {
    const startsMatch = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Uber Aeroporto',
    });
    expect(startsMatch?.rule.id).toBe(3);
    expect(startsMatch?.matchReason).toBe('starts_with');

    const containsMatch = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Compra Supermercado Extra Centro',
    });
    expect(containsMatch?.rule.id).toBe(1);
    expect(containsMatch?.matchReason).toBe('contains');

    const fuzzyMatch = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Supermecado Extra',
    });
    expect(fuzzyMatch?.rule.id).toBe(1);
    expect(fuzzyMatch?.matchReason).toBe('similar');
  });

  it('aciona regra por contato vinculado e ignora regras pausadas', () => {
    const contactMatch = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Fatura mensal',
      contactId: 99,
    });
    expect(contactMatch?.rule.id).toBe(4);
    expect(contactMatch?.matchReason).toBe('contact');

    const pausedMatch = matchTransactionFillRule(sampleRules, {
      type: 'expense',
      description: 'Aluguel apartamento',
    });
    expect(pausedMatch).toBeNull();
  });

  it('busca referência da regra pela semelhança de palavras-chave na descrição ou termos separados', () => {
    const customRules = [
      {
        id: 10,
        name: 'Energia Elétrica ENEL',
        transactionType: 'expense',
        matchMode: 'contains',
        matchText: 'enel, eletropaulo',
        fillDescription: 'Conta de Energia Elétrica ENEL',
        isActive: true,
        usageCount: 3,
      },
    ];

    const byKeyword = matchTransactionFillRule(customRules, {
      type: 'expense',
      description: 'eletropaulo',
    });
    expect(byKeyword?.rule.id).toBe(10);
    expect(byKeyword?.rule.fillDescription).toBe('Conta de Energia Elétrica ENEL');

    const byFillDescSimilarity = matchTransactionFillRule(customRules, {
      type: 'expense',
      description: 'energia eletrica',
    });
    expect(byFillDescSimilarity?.rule.id).toBe(10);
    expect(byFillDescSimilarity?.rule.fillDescription).toBe('Conta de Energia Elétrica ENEL');
  });
});

describe('financeRules — Contas a Pagar: soma geral e regra somente mês atual para todos os itens', () => {
  const inputBase = {
    currentMonth: '2026-12',
    today: '2026-12-04',
    payables: [
      {
        id: 1,
        description: 'Aluguel Dezembro',
        dueDate: '2026-12-10',
        amountCents: 150000,
        paidAmountCents: 50000, // 100000 em aberto
        status: 'partial',
        accountId: 1,
        categoryId: 1,
        supplierId: null,
      },
      {
        id: 2,
        description: 'Internet Janeiro',
        dueDate: '2027-01-10',
        amountCents: 12000,
        paidAmountCents: 0,
        status: 'pending',
        accountId: 1,
        categoryId: 1,
        supplierId: null,
      },
      {
        id: 3,
        description: 'Luz Vencida no Mês',
        dueDate: '2026-12-02',
        amountCents: 20000,
        paidAmountCents: 0,
        status: 'pending',
        accountId: 1,
        categoryId: 1,
        supplierId: null,
      },
    ],
    expenseTransactions: [
      {
        id: 10,
        type: 'expense',
        description: 'Parcela Celular 1/2',
        dueDate: '2026-12-15',
        amountCents: 30000,
        isSettled: false,
        accountId: 1,
        categoryId: 2,
        contactId: null,
      },
      {
        id: 11,
        type: 'expense',
        description: 'Parcela Celular 2/2',
        dueDate: '2027-01-15',
        amountCents: 30000,
        isSettled: false,
        accountId: 1,
        categoryId: 2,
        contactId: null,
      },
      {
        id: 12,
        type: 'expense',
        description: 'Café já pago',
        dueDate: '2026-12-03',
        amountCents: 1500,
        isSettled: true,
        accountId: 1,
        categoryId: 2,
        contactId: null,
      },
    ],
    invoices: [
      {
        id: 20,
        creditCardId: 5,
        referenceMonth: '2026-12',
        dueDate: '2026-12-20',
        totalCents: 80000,
        paidCents: 20000, // 60000 em aberto
        status: 'closed',
      },
      {
        id: 21,
        creditCardId: 5,
        referenceMonth: '2027-01',
        dueDate: '2027-01-20',
        totalCents: 40000,
        paidCents: 0,
        status: 'open',
      },
    ],
    cards: [{ id: 5, name: 'Nubank', paymentAccountId: 1 }],
  };

  it('aplica a regra do mês atual para contas, despesas pendentes e faturas e calcula a soma geral', () => {
    const res = buildUnifiedPayablesOverview({
      ...inputBase,
      currentMonthOnly: true,
    });

    // Somente itens de 2026-12:
    // Aluguel (100000) + Luz (20000) + Parcela 1/2 (30000) + Fatura Dez (60000) = 210000
    expect(res.items.length).toBe(4);
    expect(res.items.every((i) => i.dueDate.startsWith('2026-12'))).toBe(true);
    expect(res.summary.openTotalCents).toBe(210000);
    expect(res.summary.openCount).toBe(4);
    expect(res.summary.overdueTotalCents).toBe(20000);
    expect(res.summary.paidTotalCents).toBe(70000); // 50000 aluguel + 20000 fatura
    expect(res.summary.breakdown).toEqual({
      billsCents: 120000,
      pendingTxCents: 30000,
      invoicesCents: 60000,
    });
    // Soma de todos os meses para referência: 210000 + 12000 + 30000 + 40000 = 292000
    expect(res.summary.allMonthsOpenTotalCents).toBe(292000);
    expect(res.summary.allMonthsOpenCount).toBe(7);
  });

  it('permite visualizar todos os meses mantendo soma geral consistente quando regra é desativada', () => {
    const res = buildUnifiedPayablesOverview({
      ...inputBase,
      currentMonthOnly: false,
    });

    expect(res.items.length).toBe(7);
    expect(res.summary.openTotalCents).toBe(292000);
    expect(res.summary.openCount).toBe(7);
  });
});

describe('financeRules — Contas a Receber: soma cadastrada, vencidos na data base diária e mês base/atual', () => {
  const recInputBase = {
    currentMonth: '2026-12',
    receivables: [
      {
        id: 1,
        description: 'Cliente Alpha Dezembro',
        expectedDate: '2026-12-02',
        amountCents: 200000,
        receivedAmountCents: 50000, // 150000 em aberto (vencido em 2026-12-04)
        status: 'partial',
        accountId: 1,
        categoryId: 1,
        clientId: 10,
      },
      {
        id: 2,
        description: 'Cliente Beta Dezembro',
        expectedDate: '2026-12-05',
        amountCents: 100000,
        receivedAmountCents: 0, // vence dia 05 (em aberto no dia 04, vencido no dia 06)
        status: 'pending',
        accountId: 1,
        categoryId: 1,
        clientId: 11,
      },
      {
        id: 3,
        description: 'Cliente Gama Mês Anterior Vencido',
        expectedDate: '2026-11-25',
        amountCents: 80000,
        receivedAmountCents: 0, // vencido de mês anterior
        status: 'pending',
        accountId: 1,
        categoryId: 1,
        clientId: 12,
      },
      {
        id: 4,
        description: 'Cliente Delta Janeiro',
        expectedDate: '2027-01-10',
        amountCents: 120000,
        receivedAmountCents: 0, // mês futuro
        status: 'pending',
        accountId: 1,
        categoryId: 1,
        clientId: 13,
      },
    ],
    incomeTransactions: [
      {
        id: 50,
        type: 'income',
        description: 'Comissão Dezembro Pendente',
        dueDate: '2026-12-05',
        amountCents: 40000,
        isSettled: false,
        accountId: 1,
        categoryId: 2,
        contactId: null,
      },
      {
        id: 51,
        type: 'income',
        description: 'Receita já liquidada',
        dueDate: '2026-12-01',
        amountCents: 99999,
        isSettled: true,
        accountId: 1,
        categoryId: 2,
        contactId: null,
      },
    ],
  };

  it('usa o mês atual como padrão e recalcula vencidos conforme a data base atual de cada dia', () => {
    const day4 = buildUnifiedReceivablesOverview({
      ...recInputBase,
      today: '2026-12-04',
      currentMonthOnly: true,
    });

    // Itens de 2026-12: Alpha (150k rest, vencido) + Beta (100k, pendente) + Comissão tx (40k, pendente)
    expect(day4.items.length).toBe(3);
    expect(day4.summary.openTotalCents).toBe(290000);
    expect(day4.summary.registeredTotalCents).toBe(300000); // 200k + 100k cadastradas no mês
    expect(day4.summary.breakdown).toEqual({
      billsCents: 250000,
      pendingTxCents: 40000,
    });
    expect(day4.summary.overdueTotalCents).toBe(150000);
    expect(day4.summary.overdueCount).toBe(1);
    // Acumulado vencido até 2026-12-04 inclui o mês anterior (80k) + Alpha (150k) = 230k
    expect(day4.summary.allOverdueToDateCents).toBe(230000);
    expect(day4.summary.allMonthsOpenTotalCents).toBe(490000);

    // Avançando 2 dias para 2026-12-06, Beta (100k) e Comissão (40k) passam a ser vencidos automaticamente
    const day6 = buildUnifiedReceivablesOverview({
      ...recInputBase,
      today: '2026-12-06',
      currentMonthOnly: true,
    });
    expect(day6.summary.overdueTotalCents).toBe(290000);
    expect(day6.summary.overdueCount).toBe(3);
    expect(day6.summary.allOverdueToDateCents).toBe(370000);
  });

  it('filtra somente valores do mês base ou da data especificada quando informados', () => {
    const janOnly = buildUnifiedReceivablesOverview({
      ...recInputBase,
      today: '2026-12-04',
      baseMonth: '2027-01',
      currentMonthOnly: true,
    });
    expect(janOnly.items.length).toBe(1);
    expect(janOnly.summary.openTotalCents).toBe(120000);

    const specificDateRes = buildUnifiedReceivablesOverview({
      ...recInputBase,
      today: '2026-12-04',
      specificDate: '2026-12-05',
      currentMonthOnly: true,
    });
    expect(specificDateRes.items.length).toBe(2);
    expect(specificDateRes.summary.openTotalCents).toBe(140000);
  });
});

describe('financeRules — Número do documento sequencial diário (NNN.DD/MM/AAAA)', () => {
  it('formata o primeiro lançamento do dia como 001.DD/MM/AAAA e incrementa 002, 003 no mesmo dia', () => {
    expect(formatDocumentDateBR('2026-12-07')).toBe('07/12/2026');
    expect(formatDailyDocumentNumber(1, '2026-12-07')).toBe('001.07/12/2026');
    expect(formatDailyDocumentNumber(2, '2026-12-07')).toBe('002.07/12/2026');
    expect(formatDailyDocumentNumber(12, '2026-12-07')).toBe('012.07/12/2026');

    const first = computeNextDailyDocumentNumber([], '2026-12-07');
    expect(first).toEqual({
      sequence: 1,
      dateISO: '2026-12-07',
      dateBR: '07/12/2026',
      documentNumber: '001.07/12/2026',
    });

    const second = computeNextDailyDocumentNumber(['001.07/12/2026'], '2026-12-07');
    expect(second.documentNumber).toBe('002.07/12/2026');

    const third = computeNextDailyDocumentNumber(['001.07/12/2026', '002.07/12/2026'], '2026-12-07');
    expect(third.documentNumber).toBe('003.07/12/2026');
  });

  it('reinicia a contagem em 001 ao mudar o dia e evita duplicação quando há exclusão intermediária', () => {
    // Mesmo havendo apenas 001 e 003 (002 excluído), o próximo deve ser 004.07/12/2026
    const afterDelete = computeNextDailyDocumentNumber(
      ['001.07/12/2026', '003.07/12/2026', '009.06/12/2026', null],
      '2026-12-07'
    );
    expect(afterDelete.sequence).toBe(4);
    expect(afterDelete.documentNumber).toBe('004.07/12/2026');

    // No dia seguinte (08/12/2026), volta a 001.08/12/2026
    const nextDay = computeNextDailyDocumentNumber(
      ['001.07/12/2026', '002.07/12/2026', '003.07/12/2026'],
      '2026-12-08'
    );
    expect(nextDay.sequence).toBe(1);
    expect(nextDay.documentNumber).toBe('001.08/12/2026');
  });
});

describe('financeRules — Ordenação alfabética automática (contatos, categorias e subcategorias)', () => {
  it('ordena contatos em ordem alfabética pt-BR ignorando maiúsculas/minúsculas e acentos', () => {
    const sorted = sortByNameAlphabetical([
      { id: 1, name: 'Zebra Serviços' },
      { id: 2, name: 'álvaro Andrade' },
      { id: 3, name: 'Banco Inter' },
      { id: 4, name: 'América Energia' },
    ]);

    expect(sorted.map((c) => c.name)).toEqual([
      'álvaro Andrade',
      'América Energia',
      'Banco Inter',
      'Zebra Serviços',
    ]);
  });

  it('ordena categorias e suas subcategorias em ordem alfabética', () => {
    const sorted = sortCategoriesAlphabetical([
      {
        id: 10,
        name: 'Transporte',
        subcategories: [
          { id: 1, name: 'Uber' },
          { id: 2, name: 'Combustível' },
          { id: 3, name: 'Estacionamento' },
        ],
      },
      {
        id: 20,
        name: 'Alimentação',
        subcategories: [
          { id: 4, name: 'Supermercado' },
          { id: 5, name: 'Açougue' },
          { id: 6, name: 'Padaria' },
        ],
      },
      {
        id: 30,
        name: 'Moradia',
        subcategories: [],
      },
    ]);

    expect(sorted.map((c) => c.name)).toEqual(['Alimentação', 'Moradia', 'Transporte']);
    expect(sorted[0].subcategories?.map((s) => s.name)).toEqual(['Açougue', 'Padaria', 'Supermercado']);
    expect(sorted[2].subcategories?.map((s) => s.name)).toEqual(['Combustível', 'Estacionamento', 'Uber']);
  });

  it('reorganiza automaticamente em ordem alfabética sempre que uma nova categoria ou subcategoria é criada', () => {
    const initial = [
      { id: 1, name: 'Moradia', subcategories: [{ id: 101, name: 'Condomínio' }] },
      { id: 2, name: 'Transporte', subcategories: [{ id: 201, name: 'Uber' }] },
    ];

    // Criando categoria iniciando com "Água" e depois "Lazer"
    const withAgua = upsertCategorySorted(initial, { id: 3, name: 'água e Esgoto', subcategories: [] });
    expect(withAgua.map((c) => c.name)).toEqual(['água e Esgoto', 'Moradia', 'Transporte']);

    const withLazer = upsertCategorySorted(withAgua, { id: 4, name: 'Lazer', subcategories: [] });
    expect(withLazer.map((c) => c.name)).toEqual(['água e Esgoto', 'Lazer', 'Moradia', 'Transporte']);

    // Criando subcategoria "Aluguel" dentro de "Moradia" e "Combustível" dentro de "Transporte"
    const withAluguel = upsertSubcategorySorted(withLazer, 1, { id: 102, name: 'Aluguel' });
    const moradia = withAluguel.find((c) => c.id === 1)!;
    expect(moradia.subcategories?.map((s) => s.name)).toEqual(['Aluguel', 'Condomínio']);

    const withCombustivel = upsertSubcategorySorted(withAluguel, 2, { id: 202, name: 'Combustível' });
    const transporte = withCombustivel.find((c) => c.id === 2)!;
    expect(transporte.subcategories?.map((s) => s.name)).toEqual(['Combustível', 'Uber']);
  });
});

describe('financeRules — Lembretes da tela inicial (despesas previstas na data atualizada e fechamento de todos os cartões)', () => {
  const baseCards = [
    {
      id: 1,
      name: 'Nubank Ultravioleta',
      issuerBank: 'Nubank',
      closingDay: 9,
      dueDay: 16,
      color: '#820AD1',
      isArchived: false,
    },
    {
      id: 2,
      name: 'Itaú Black',
      issuerBank: 'Itaú',
      closingDay: 12,
      dueDay: 20,
      color: '#EC7000',
      isArchived: false,
    },
    {
      id: 3,
      name: 'Inter Gold',
      issuerBank: 'Inter',
      closingDay: 25,
      dueDay: 5,
      color: '#FF7A00',
      isArchived: false,
    },
    {
      id: 4,
      name: 'Cartão Antigo Arquivado',
      issuerBank: 'BB',
      closingDay: 10,
      dueDay: 18,
      color: '#003366',
      isArchived: true,
    },
  ];

  const basePayables = [
    {
      id: 10,
      description: 'Aluguel Escritório',
      dueDate: '2026-12-09',
      amountCents: 200000,
      paidAmountCents: 50000, // 150000 restante
      status: 'partial',
      accountId: 1,
    },
    {
      id: 11,
      description: 'Energia Elétrica (amanhã)',
      dueDate: '2026-12-10',
      amountCents: 32000,
      paidAmountCents: 0,
      status: 'pending',
      accountId: 1,
    },
    {
      id: 12,
      description: 'Internet Já Paga',
      dueDate: '2026-12-09',
      amountCents: 12000,
      paidAmountCents: 12000,
      status: 'paid',
      accountId: 1,
    },
  ];

  const baseTxs = [
    {
      id: 20,
      type: 'expense',
      description: 'Manutenção Notebook Previsto',
      dueDate: '2026-12-09',
      amountCents: 45000,
      isSettled: false,
      accountId: 1,
    },
    {
      id: 21,
      type: 'expense',
      description: 'Almoço já liquidado',
      dueDate: '2026-12-09',
      amountCents: 5000,
      isSettled: true,
      accountId: 1,
    },
    {
      id: 22,
      type: 'income',
      description: 'Recebimento Freela (ignorar em despesas)',
      dueDate: '2026-12-09',
      amountCents: 100000,
      isSettled: false,
      accountId: 1,
    },
  ];

  const baseInvoices = [
    {
      id: 30,
      creditCardId: 1,
      referenceMonth: '2026-12',
      closingDate: '2026-12-09',
      dueDate: '2026-12-16',
      status: 'open',
      totalCents: 98000,
      paidCents: 0,
    },
    {
      id: 31,
      creditCardId: 2,
      referenceMonth: '2026-12',
      closingDate: '2026-12-12',
      dueDate: '2026-12-20',
      status: 'open',
      totalCents: 150000,
      paidCents: 20000,
    },
    {
      id: 32,
      creditCardId: 3,
      referenceMonth: '2026-12',
      closingDate: '2026-12-25',
      dueDate: '2027-01-05',
      status: 'paid', // já paga -> deve projetar próximo fechamento 2027-01-25
      totalCents: 40000,
      paidCents: 40000,
    },
  ];

  it('lista todas as despesas previstas vencendo na data atualizada e atualiza ao mudar de dia', () => {
    const dec09 = buildHomeScreenReminders({
      today: '2026-12-09',
      payables: basePayables,
      expenseTransactions: baseTxs,
      cards: baseCards,
      invoices: baseInvoices,
    });

    expect(dec09.referenceDate).toBe('2026-12-09');
    expect(dec09.expensesDueTodayCount).toBe(2);
    expect(dec09.expensesDueTodayTotalCents).toBe(195000); // 150000 Aluguel + 45000 Notebook
    expect(dec09.expensesDueToday.map((e) => e.description)).toEqual([
      'Aluguel Escritório',
      'Manutenção Notebook Previsto',
    ]);

    // Avançando para 2026-12-10, Energia Elétrica passa a vencer na data atualizada
    const dec10 = buildHomeScreenReminders({
      today: '2026-12-10',
      payables: basePayables,
      expenseTransactions: baseTxs,
      cards: baseCards,
      invoices: baseInvoices,
    });
    expect(dec10.expensesDueTodayCount).toBe(1);
    expect(dec10.expensesDueTodayTotalCents).toBe(32000);
    expect(dec10.expensesDueToday[0].description).toBe('Energia Elétrica (amanhã)');
  });

  it('abrange todos os cartões de crédito ativos cadastrados e calcula fechamento e urgência corretamente', () => {
    const reminders = buildHomeScreenReminders({
      today: '2026-12-09',
      payables: basePayables,
      expenseTransactions: baseTxs,
      cards: baseCards,
      invoices: baseInvoices,
    });

    expect(reminders.totalRegisteredCards).toBe(3); // Exclui cartão arquivado
    expect(reminders.cardClosingReminders).toHaveLength(3);

    // Ordenado do fechamento mais próximo para o mais distante: Nubank (hoje) -> Itaú (+3d) -> Inter (+47d em jan)
    const [nubank, itau, inter] = reminders.cardClosingReminders;
    expect(nubank.cardName).toBe('Nubank Ultravioleta');
    expect(nubank.closingStatus).toBe('today');
    expect(nubank.daysUntilClosing).toBe(0);
    expect(nubank.invoiceTotalCents).toBe(98000);

    expect(itau.cardName).toBe('Itaú Black');
    expect(itau.closingStatus).toBe('soon');
    expect(itau.daysUntilClosing).toBe(3);
    expect(itau.invoiceTotalCents).toBe(130000);

    expect(inter.cardName).toBe('Inter Gold');
    expect(inter.closingStatus).toBe('upcoming');
    expect(inter.closingDate).toBe('2027-01-25');
  });
});

describe('financeRules — Classificação de status dos lançamentos pela data de vencimento', () => {
  const today = '2026-12-10';

  it('mantém Liquidado quando o lançamento já foi pago/recebido', () => {
    const res = classifyLaunchDueStatus({ isSettled: true, dueDate: '2026-12-01', today });
    expect(res).toEqual({ code: 'settled', label: 'Liquidado', daysDiff: 0 });
  });

  it('classifica como A vencer quando faltar mais de 5 dias para o vencimento', () => {
    const res6 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-16', today });
    expect(res6).toEqual({ code: 'upcoming', label: 'A vencer', daysDiff: 6 });

    const res20 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-30', today });
    expect(res20).toEqual({ code: 'upcoming', label: 'A vencer', daysDiff: 20 });
  });

  it('classifica como A vencer em X dia(s) quando faltar 5 dias ou menos', () => {
    const res5 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-15', today });
    expect(res5).toEqual({ code: 'due_soon', label: 'A vencer em 5 dias', daysDiff: 5 });

    const res1 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-11', today });
    expect(res1).toEqual({ code: 'due_soon', label: 'A vencer em 1 dia', daysDiff: 1 });
  });

  it('classifica como Vence hoje quando a data de vencimento é igual à data atual', () => {
    const res = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-10', today });
    expect(res).toEqual({ code: 'due_today', label: 'Vence hoje', daysDiff: 0 });
  });

  it('classifica lançamentos vencidos e não pagos como Vencido há X dia(s)', () => {
    const res1 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-09', today });
    expect(res1).toEqual({ code: 'overdue', label: 'Vencido há 1 dia', daysDiff: -1 });

    const res5 = classifyLaunchDueStatus({ isSettled: false, dueDate: '2026-12-05', today });
    expect(res5).toEqual({ code: 'overdue', label: 'Vencido há 5 dias', daysDiff: -5 });
  });
});

describe('financeRules — Contas Vencidas (todos os tipos e contas + totalização de pagamentos)', () => {
  const accounts = [
    { id: 1, name: 'Conta Itaú' },
    { id: 2, name: 'Conta Nubank' },
  ];
  const creditCards = [
    { id: 10, name: 'Nubank Black', paymentAccountId: 2 },
  ];

  it('agrega todas as contas vencidas de todos os tipos e contas bancárias excluindo itens pagos/futuros', () => {
    const overview = buildOverdueAccountsOverview({
      today: '2026-12-14',
      accounts,
      creditCards,
      payables: [
        {
          id: 1,
          description: 'Aluguel Atrasado',
          dueDate: '2026-12-10',
          amountCents: 150000,
          paidAmountCents: 50000, // 100000 restante
          status: 'partial',
          accountId: 1,
          categoryId: 3,
          supplierId: 7,
        },
        {
          id: 2,
          description: 'Conta já quitada',
          dueDate: '2026-12-01',
          amountCents: 30000,
          paidAmountCents: 30000,
          status: 'paid',
          accountId: 1,
          categoryId: 3,
          supplierId: null,
        },
        {
          id: 3,
          description: 'Conta vence hoje (não vencida ainda)',
          dueDate: '2026-12-14',
          amountCents: 20000,
          paidAmountCents: 0,
          status: 'pending',
          accountId: 2,
          categoryId: 3,
          supplierId: null,
        },
      ],
      receivables: [
        {
          id: 20,
          description: 'Honorários Cliente X',
          expectedDate: '2026-12-08',
          amountCents: 220000,
          receivedAmountCents: 0,
          status: 'pending',
          accountId: 2,
          categoryId: 1,
          clientId: 8,
        },
      ],
      transactions: [
        {
          id: 100,
          type: 'expense',
          description: 'Internet Pendente Vencida',
          dueDate: '2026-12-12',
          amountCents: 12000,
          isSettled: false,
          accountId: 1,
          categoryId: 4,
          contactId: null,
        },
        {
          id: 101,
          type: 'income',
          description: 'Reembolso Pendente Vencido',
          dueDate: '2026-12-13',
          amountCents: 8000,
          isSettled: false,
          accountId: null,
          categoryId: 2,
          contactId: null,
        },
        {
          id: 102,
          type: 'transfer_out',
          description: 'Transferência ignorada',
          dueDate: '2026-12-05',
          amountCents: 50000,
          isSettled: false,
          accountId: 1,
          categoryId: null,
          contactId: null,
        },
      ],
      invoices: [
        {
          id: 50,
          creditCardId: 10,
          referenceMonth: '2026-12',
          dueDate: '2026-12-11',
          totalCents: 90000,
          paidCents: 10000, // 80000 restante
          status: 'overdue',
        },
      ],
    });

    expect(overview.items).toHaveLength(5);
    expect(overview.summary.overdueOutflowsCents).toBe(100000 + 12000 + 80000);
    expect(overview.summary.overdueOutflowsCount).toBe(3);
    expect(overview.summary.overdueInflowsCents).toBe(220000 + 8000);
    expect(overview.summary.overdueInflowsCount).toBe(2);
    expect(overview.summary.breakdown).toEqual({
      payablesCents: 100000,
      payablesCount: 1,
      expenseTxCents: 12000,
      expenseTxCount: 1,
      invoicesCents: 80000,
      invoicesCount: 1,
      receivablesCents: 220000,
      receivablesCount: 1,
      incomeTxCents: 8000,
      incomeTxCount: 1,
    });
    expect(overview.summary.totalsByAccount.length).toBe(3); // Itaú, Nubank e Sem conta vinculada
  });

  it('totaliza corretamente os pagamentos e recebimentos realizados pelo atalho Contas Vencidas', () => {
    const hubSummary = computeOverdueHubPaymentsSummary({
      accounts,
      transactions: [
        {
          id: 201,
          type: 'expense',
          description: 'Aluguel Atrasado',
          amountCents: 100000,
          dueDate: '2026-12-10',
          settlementDate: '2026-12-14',
          isSettled: true,
          accountId: 1,
          categoryId: 3,
          contactId: 7,
          settlementSource: 'overdue_hub',
        },
        {
          id: 202,
          type: 'invoice_payment',
          description: 'Pagamento Fatura Nubank Black (2026-12)',
          amountCents: 80000,
          dueDate: '2026-12-11',
          settlementDate: '2026-12-14',
          isSettled: true,
          accountId: 2,
          categoryId: null,
          contactId: null,
          settlementSource: 'overdue_hub',
        },
        {
          id: 203,
          type: 'income',
          description: 'Honorários Cliente X',
          amountCents: 220000,
          dueDate: '2026-12-08',
          settlementDate: '2026-12-14',
          isSettled: true,
          accountId: 2,
          categoryId: 1,
          contactId: 8,
          settlementSource: 'overdue_hub',
        },
        {
          id: 204,
          type: 'expense',
          description: 'Lançamento comum (não Contas Vencidas)',
          amountCents: 50000,
          dueDate: '2026-12-14',
          settlementDate: '2026-12-14',
          isSettled: true,
          accountId: 1,
          categoryId: 3,
          contactId: null,
          settlementSource: null,
        },
      ],
    });

    expect(hubSummary.paidOutflowsCents).toBe(180000);
    expect(hubSummary.receivedInflowsCents).toBe(220000);
    expect(hubSummary.totalSettledAllCents).toBe(400000);
    expect(hubSummary.paidCount).toBe(2);
    expect(hubSummary.receivedCount).toBe(1);
    expect(hubSummary.totalCount).toBe(3);
    expect(hubSummary.byAccount).toHaveLength(2);
    expect(hubSummary.history.map((h) => h.id)).toEqual([203, 202, 201]);
  });
});

describe('apiHelpers — Filtro por período (data de início e data final)', () => {
  it('filtra datas corretamente com início e fim, apenas início ou apenas fim', () => {
    expect(isDateWithinPeriod('2026-12-10', '', '')).toBe(true);
    expect(isDateWithinPeriod('2026-12-10', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isDateWithinPeriod('2026-12-01', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isDateWithinPeriod('2026-12-31', '2026-12-01', '2026-12-31')).toBe(true);
    expect(isDateWithinPeriod('2026-11-30', '2026-12-01', '2026-12-31')).toBe(false);
    expect(isDateWithinPeriod('2027-01-01', '2026-12-01', '2026-12-31')).toBe(false);
    expect(isDateWithinPeriod('2026-12-15', '2026-12-10', '')).toBe(true);
    expect(isDateWithinPeriod('2026-12-05', '2026-12-10', '')).toBe(false);
    expect(isDateWithinPeriod('2026-12-05', '', '2026-12-10')).toBe(true);
    expect(isDateWithinPeriod('2026-12-15', '', '2026-12-10')).toBe(false);
    expect(isDateWithinPeriod(null, '2026-12-01', '2026-12-31')).toBe(false);
  });
});

describe('financeRules — Edição e exclusão de despesas da fatura (parcela única ou seguintes)', () => {
  const siblings = [
    {
      id: 101,
      creditCardId: 1,
      invoiceId: 11,
      purchaseGroupId: 'cc_group_1',
      description: 'Notebook Dell (1/4)',
      installmentNumber: 1,
      totalInstallments: 4,
      amountCents: 100000,
      purchaseDate: '2026-10-05',
      categoryId: 5,
      subcategoryId: null,
      costCenterId: null,
      notes: null,
      status: 'paid',
    },
    {
      id: 102,
      creditCardId: 1,
      invoiceId: 12,
      purchaseGroupId: 'cc_group_1',
      description: 'Notebook Dell (2/4)',
      installmentNumber: 2,
      totalInstallments: 4,
      amountCents: 100000,
      purchaseDate: '2026-10-05',
      categoryId: 5,
      subcategoryId: null,
      costCenterId: null,
      notes: null,
      status: 'billed',
    },
    {
      id: 103,
      creditCardId: 1,
      invoiceId: 13,
      purchaseGroupId: 'cc_group_1',
      description: 'Notebook Dell (3/4)',
      installmentNumber: 3,
      totalInstallments: 4,
      amountCents: 100000,
      purchaseDate: '2026-10-05',
      categoryId: 5,
      subcategoryId: null,
      costCenterId: null,
      notes: null,
      status: 'pending',
    },
    {
      id: 104,
      creditCardId: 1,
      invoiceId: 14,
      purchaseGroupId: 'cc_group_1',
      description: 'Notebook Dell (4/4)',
      installmentNumber: 4,
      totalInstallments: 4,
      amountCents: 100000,
      purchaseDate: '2026-10-05',
      categoryId: 5,
      subcategoryId: null,
      costCenterId: null,
      notes: null,
      status: 'pending',
    },
  ];

  it('formata descrição preservando numeração das parcelas ao alterar em lote', () => {
    expect(stripInstallmentSuffix('Notebook Dell (2/4)')).toBe('Notebook Dell');
    expect(formatInstallmentDescriptionForScope('MacBook Air (2/4)', 3, 4)).toBe('MacBook Air (3/4)');
    expect(formatInstallmentDescriptionForScope('MacBook Air', 4, 4)).toBe('MacBook Air (4/4)');
    expect(formatInstallmentDescriptionForScope('Café da manhã', 1, 1)).toBe('Café da manhã');
  });

  it('aplica edição somente na parcela escolhida quando scope = single', () => {
    const plan = planCardInstallmentUpdates({
      siblings,
      targetId: 102,
      scope: 'single',
      patch: {
        description: 'Notebook Dell Pro (2/4)',
        amountCents: 125000,
        categoryId: 8,
      },
    });

    expect(plan.updates).toHaveLength(1);
    expect(plan.updates[0]).toMatchObject({
      id: 102,
      invoiceId: 12,
      description: 'Notebook Dell Pro (2/4)',
      amountCents: 125000,
      categoryId: 8,
    });
    expect(plan.affectedInvoiceIds).toEqual([12]);
    expect(plan.limitDeltaCents).toBe(25000);
  });

  it('propaga edição para a parcela atual e todas as parcelas seguintes quando scope = following', () => {
    const plan = planCardInstallmentUpdates({
      siblings,
      targetId: 102,
      scope: 'following',
      patch: {
        description: 'MacBook Pro (2/4)',
        amountCents: 115000,
        categoryId: 9,
        subcategoryId: 21,
        costCenterId: 3,
        notes: 'Atualizado',
      },
    });

    // Parcelas 2, 3 e 4 atualizadas; parcela 1 (anterior e paga) permanece intacta
    expect(plan.updates).toHaveLength(3);
    expect(plan.updates.map((u) => [u.id, u.description, u.amountCents, u.categoryId, u.subcategoryId])).toEqual([
      [102, 'MacBook Pro (2/4)', 115000, 9, 21],
      [103, 'MacBook Pro (3/4)', 115000, 9, 21],
      [104, 'MacBook Pro (4/4)', 115000, 9, 21],
    ]);
    expect(plan.affectedInvoiceIds).toEqual([12, 13, 14]);
    expect(plan.limitDeltaCents).toBe(45000);
  });

  it('planeja exclusão individual ou de todas as parcelas seguintes recalculando faturas afetadas', () => {
    const singleDel = planCardInstallmentDeletions({
      siblings,
      targetId: 103,
      scope: 'single',
    });
    expect(singleDel.idsToDelete).toEqual([103]);
    expect(singleDel.affectedInvoiceIds).toEqual([13]);
    expect(singleDel.deletedTotalCents).toBe(100000);

    const followingDel = planCardInstallmentDeletions({
      siblings,
      targetId: 102,
      scope: 'following',
    });
    expect(followingDel.idsToDelete).toEqual([102, 103, 104]);
    expect(followingDel.affectedInvoiceIds).toEqual([12, 13, 14]);
    expect(followingDel.deletedTotalCents).toBe(300000);
  });
});
