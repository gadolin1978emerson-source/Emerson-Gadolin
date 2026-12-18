import React, { useEffect, useState } from 'react';
import { Check, CreditCard, Landmark, PieChart, Sparkles, Target } from 'lucide-react';
import { apiFetch, parseCurrencyToCents, sortCategoriesAlphabetical, todayISO } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, KendyLogo, inputCls, labelCls } from '../ui/Primitives.tsx';

export function OnboardingWizard({ onFinished }: { onFinished: () => void }) {
  const { user, refreshMe, notifyToast } = useAuth();
  const [step, setStep] = useState<number>(user?.profile?.onboardingStep || 1);
  const [saving, setSaving] = useState(false);

  // Step 2: Account
  const [institutions, setInstitutions] = useState<Array<{ id: number; name: string; brandColor: string }>>([]);
  const [accName, setAccName] = useState('Conta Corrente Principal');
  const [accInstId, setAccInstId] = useState('');
  const [accBalance, setAccBalance] = useState('0,00');
  const [createdAccountId, setCreatedAccountId] = useState<number | null>(null);

  // Step 3: Card
  const [cardName, setCardName] = useState('Cartão Principal');
  const [cardBank, setCardBank] = useState('Nubank');
  const [cardLimit, setCardLimit] = useState('5000,00');
  const [cardClosing, setCardClosing] = useState('25');
  const [cardDue, setCardDue] = useState('5');

  // Step 4: Budget
  const [categories, setCategories] = useState<Array<{ id: number; name: string; type: string }>>([]);
  const [budgetCatId, setBudgetCatId] = useState('');
  const [budgetLimit, setBudgetLimit] = useState('1500,00');

  // Step 5: Goal
  const [goalName, setGoalName] = useState('Reserva de Emergência');
  const [goalTarget, setGoalTarget] = useState('10000,00');
  const [goalDate, setGoalDate] = useState(`${new Date().getFullYear() + 1}-12-31`);

  useEffect(() => {
    void apiFetch<Array<{ id: number; name: string; brandColor: string }>>('/api/institutions').then(setInstitutions);
    void apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories').then((cats) => {
      const exp = sortCategoriesAlphabetical(cats.filter((c) => c.type === 'expense'));
      setCategories(exp);
      if (exp[0]) setBudgetCatId(String(exp[0].id));
    });
  }, []);

  const persistStep = async (nextStep: number, completed = false, loadDemo = false) => {
    await apiFetch('/api/me/onboarding', {
      method: 'POST',
      body: JSON.stringify({ step: nextStep, completed, loadDemo }),
    });
    if (completed) {
      await refreshMe();
      onFinished();
    } else {
      setStep(nextStep);
    }
  };

  const handleLoadDemoAndFinish = async () => {
    setSaving(true);
    try {
      await persistStep(6, true, true);
      notifyToast('Ambiente preparado', 'Dados marcados como [DEMO] carregados para exploração.', 'success');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateAccount = async () => {
    setSaving(true);
    try {
      const acc = await apiFetch<{ id: number }>('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: accName,
          institutionId: accInstId ? Number(accInstId) : null,
          accountType: 'corrente',
          initialBalanceCents: parseCurrencyToCents(accBalance),
          initialBalanceDate: todayISO(),
        }),
      });
      setCreatedAccountId(acc.id);
      notifyToast('Conta cadastrada!', accName, 'success');
      await persistStep(3);
    } catch (e) {
      notifyToast('Erro', e instanceof Error ? e.message : 'Erro ao criar conta.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCard = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/credit-cards', {
        method: 'POST',
        body: JSON.stringify({
          name: cardName,
          issuerBank: cardBank,
          limitTotalCents: parseCurrencyToCents(cardLimit),
          closingDay: Number(cardClosing),
          dueDay: Number(cardDue),
          paymentAccountId: createdAccountId,
        }),
      });
      notifyToast('Cartão cadastrado!', cardName, 'success');
      await persistStep(4);
    } catch (e) {
      notifyToast('Erro', e instanceof Error ? e.message : 'Erro ao criar cartão.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBudget = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/budgets', {
        method: 'POST',
        body: JSON.stringify({
          month: todayISO().slice(0, 7),
          categoryId: budgetCatId ? Number(budgetCatId) : null,
          limitCents: parseCurrencyToCents(budgetLimit),
        }),
      });
      notifyToast('Orçamento definido!', 'Limite mensal salvo.', 'success');
      await persistStep(5);
    } catch (e) {
      notifyToast('Erro', e instanceof Error ? e.message : 'Erro ao criar orçamento.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateGoal = async () => {
    setSaving(true);
    try {
      await apiFetch('/api/goals', {
        method: 'POST',
        body: JSON.stringify({
          name: goalName,
          targetAmountCents: parseCurrencyToCents(goalTarget),
          targetDate: goalDate,
        }),
      });
      notifyToast('Meta criada!', goalName, 'success');
      await persistStep(6);
    } catch (e) {
      notifyToast('Erro', e instanceof Error ? e.message : 'Erro ao criar meta.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const stepsLabels = [
    { num: 1, title: 'Boas-vindas', icon: Sparkles },
    { num: 2, title: 'Contas', icon: Landmark },
    { num: 3, title: 'Cartões', icon: CreditCard },
    { num: 4, title: 'Orçamento', icon: PieChart },
    { num: 5, title: 'Metas', icon: Target },
    { num: 6, title: 'Conclusão', icon: Check },
  ];

  return (
    <div className="min-h-screen bg-[#F3F5F7] dark:bg-[#0F171C] flex flex-col items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <KendyLogo size="md" />
          <button
            type="button"
            onClick={() => persistStep(6, true, false)}
            className="text-xs font-medium text-slate-500 hover:text-[#142B35] dark:hover:text-white cursor-pointer"
          >
            Pular assistente e ir ao Dashboard
          </button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {stepsLabels.map((s) => {
            const Icon = s.icon;
            const active = step === s.num;
            const done = step > s.num;
            return (
              <div
                key={s.num}
                className={`p-2.5 rounded-lg border text-center transition-colors ${
                  active
                    ? 'bg-[#142B35] text-white border-[#142B35] dark:bg-[#D6B45B] dark:text-[#142B35] dark:border-[#D6B45B]'
                    : done
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                    : 'bg-white dark:bg-[#19262E] text-slate-500 border-slate-200 dark:border-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 mx-auto mb-1" />
                <p className="text-[11px] font-medium truncate">{s.title}</p>
              </div>
            );
          })}
        </div>

        <Card className="p-6 sm:p-8">
          {step === 1 && (
            <div className="space-y-6">
              <div className="space-y-2">
                <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
                  Bem-vindo ao KendyWeb!
                </h1>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Vamos organizar sua vida financeira em poucos passos. Suas categorias padrão e formas de pagamento já foram inicializadas automaticamente.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 pt-2">
                <Button variant="primary" size="lg" onClick={() => persistStep(2)}>
                  Começar configuração guiada
                </Button>
                <Button variant="secondary" size="lg" onClick={handleLoadDemoAndFinish} disabled={saving}>
                  Explorar com dados [DEMO] (removíveis)
                </Button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-display font-semibold text-[#142B35] dark:text-white">
                  Etapa 2 — Cadastre sua primeira conta bancária
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Informe o banco e o saldo inicial atual para acompanhar seus saldos e extratos.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Nome da conta</label>
                  <input value={accName} onChange={(e) => setAccName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Instituição financeira</label>
                  <select value={accInstId} onChange={(e) => setAccInstId(e.target.value)} className={inputCls}>
                    <option value="">Selecione um banco</option>
                    {institutions.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Saldo inicial (R$)</label>
                  <input value={accBalance} onChange={(e) => setAccBalance(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                </div>
              </div>
              <div className="flex justify-between pt-4">
                <Button variant="ghost" onClick={() => persistStep(3)}>
                  Pular etapa
                </Button>
                <Button variant="primary" onClick={handleCreateAccount} disabled={saving}>
                  Salvar conta e avançar
                </Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-display font-semibold text-[#142B35] dark:text-white">
                  Etapa 3 — Cadastre seu cartão de crédito
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Controle faturas, datas de fechamento e parcelamentos automaticamente.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Nome do cartão</label>
                  <input value={cardName} onChange={(e) => setCardName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Banco emissor</label>
                  <input value={cardBank} onChange={(e) => setCardBank(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Limite total (R$)</label>
                  <input value={cardLimit} onChange={(e) => setCardLimit(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={labelCls}>Dia fechamento</label>
                    <input type="number" min={1} max={31} value={cardClosing} onChange={(e) => setCardClosing(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Dia vencimento</label>
                    <input type="number" min={1} max={31} value={cardDue} onChange={(e) => setCardDue(e.target.value)} className={inputCls} />
                  </div>
                </div>
              </div>
              <div className="flex justify-between pt-4">
                <Button variant="ghost" onClick={() => persistStep(4)}>
                  Pular etapa
                </Button>
                <Button variant="primary" onClick={handleCreateCard} disabled={saving}>
                  Salvar cartão e avançar
                </Button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-display font-semibold text-[#142B35] dark:text-white">
                  Etapa 4 — Defina um orçamento mensal
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Receba alertas automáticos ao atingir 50%, 70%, 80% e 100% do limite.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Categoria de despesa</label>
                  <select value={budgetCatId} onChange={(e) => setBudgetCatId(e.target.value)} className={inputCls}>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Limite mensal (R$)</label>
                  <input value={budgetLimit} onChange={(e) => setBudgetLimit(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                </div>
              </div>
              <div className="flex justify-between pt-4">
                <Button variant="ghost" onClick={() => persistStep(5)}>
                  Pular etapa
                </Button>
                <Button variant="primary" onClick={handleCreateBudget} disabled={saving}>
                  Salvar orçamento e avançar
                </Button>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-xl font-display font-semibold text-[#142B35] dark:text-white">
                  Etapa 5 — Crie sua primeira meta financeira
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Acompanhe seus aportes e estimativa de conclusão.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Nome da meta</label>
                  <input value={goalName} onChange={(e) => setGoalName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>Valor desejado (R$)</label>
                  <input value={goalTarget} onChange={(e) => setGoalTarget(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                </div>
                <div>
                  <label className={labelCls}>Data prevista</label>
                  <input type="date" value={goalDate} onChange={(e) => setGoalDate(e.target.value)} className={inputCls} />
                </div>
              </div>
              <div className="flex justify-between pt-4">
                <Button variant="ghost" onClick={() => persistStep(6)}>
                  Pular etapa
                </Button>
                <Button variant="primary" onClick={handleCreateGoal} disabled={saving}>
                  Salvar meta e avançar
                </Button>
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-6 text-center py-4">
              <div className="w-12 h-12 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <Check className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h2 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
                  Tudo pronto no KendyWeb!
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                  Seu ambiente financeiro está configurado e isolado com segurança. Você pode alterar ou adicionar novos registros a qualquer momento.
                </p>
              </div>
              <Button variant="gold" size="lg" onClick={() => persistStep(6, true, false)}>
                Acessar meu Dashboard
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
