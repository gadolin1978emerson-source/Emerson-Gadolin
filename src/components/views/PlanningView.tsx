import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  Minus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Target,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  apiFetch,
  currentMonthISO,
  formatBRL,
  formatDateBR,
  parseCurrencyToCents,
  sortCategoriesAlphabetical,
  todayISO,
} from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, Modal, inputCls, labelCls } from '../ui/Primitives.tsx';

type BudgetGoalMode = 'balanced' | 'economy' | 'conservative';

interface AiSuggestionItem {
  categoryId: number;
  categoryName: string;
  suggestedLimitCents: number;
  rationale: string;
  trend: 'alta' | 'estavel' | 'queda' | 'sem_historico';
  priority: 'essencial' | 'otimizar' | 'controlar';
  monthlyCents: Array<{ month: string; spentCents: number }>;
  total3MonthsCents: number;
  average3MonthsCents: number;
  averageActiveMonthsCents: number;
  existingBudgetId: number | null;
  currentLimitCents: number | null;
}

interface AiSuggestionsResponse {
  month: string;
  goalMode: BudgetGoalMode;
  analyzedMonths: string[];
  total3MonthsSpentCents: number;
  avgMonthlySpentCents: number;
  avgMonthlyIncomeCents: number;
  uncategorized3MonthsCents: number;
  overallSummary: string;
  suggestions: AiSuggestionItem[];
}

interface BudgetAlertRecord {
  id: number;
  budgetId: number;
  thresholdPercent: number;
  triggeredAt: string;
  acknowledged: boolean;
}

interface BudgetRecord {
  id: number;
  month: string;
  categoryId: number | null;
  subcategoryId: number | null;
  costCenterId: number | null;
  limitCents: number;
  spentCents: number;
  remainingCents: number;
  percentUsed: number;
  thresholds: number[];
  alertsEnabled: boolean;
  warningThreshold: number | null;
  isWarning: boolean;
  isExceeded: boolean;
  alertLevel: 'ok' | 'attention' | 'warning' | 'exceeded';
  crossedThresholds: number[];
  highestCrossed: number | null;
  alerts: BudgetAlertRecord[];
  latestAlert: BudgetAlertRecord | null;
  hasUnacknowledgedAlert: boolean;
}

const BANNER_PREF_KEY = 'kendyweb_budget_banner_alerts';
const TOAST_PREF_KEY = 'kendyweb_budget_toast_alerts';
const DEFAULT_WARN_PREF_KEY = 'kendyweb_budget_default_warning';
const DEFAULT_MILESTONES_PREF_KEY = 'kendyweb_budget_default_milestones';

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const val = localStorage.getItem(key);
    if (val === null) return fallback;
    return val !== 'false';
  } catch {
    return fallback;
  }
}

function readDefaultWarningPref(): number {
  try {
    const raw = Number(localStorage.getItem(DEFAULT_WARN_PREF_KEY));
    if (Number.isFinite(raw) && raw >= 10 && raw <= 99) return raw;
  } catch {
    // fallback
  }
  return 80;
}

function readDefaultMilestonesPref(): number[] {
  try {
    const raw = localStorage.getItem(DEFAULT_MILESTONES_PREF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(Number).filter(Number.isFinite);
    }
  } catch {
    // fallback
  }
  return [50, 70, 100];
}

export function PlanningView({
  initialTab = 'budgets',
}: {
  initialTab?: 'budgets' | 'goals' | 'cost_centers' | 'patrimony';
}) {
  const { realtimeTick, notifyToast } = useAuth();
  const [tab, setTab] = useState<'budgets' | 'goals' | 'cost_centers' | 'patrimony'>(initialTab);
  const [month, setMonth] = useState(currentMonthISO());

  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [goals, setGoals] = useState<Array<Record<string, unknown>>>([]);
  const [costCenters, setCostCenters] = useState<Array<{ id: number; name: string; description: string | null; color: string }>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string; type: string }>>([]);
  const [accounts, setAccounts] = useState<Array<{ id: number; name: string }>>([]);
  const [patrimony, setPatrimony] = useState<{
    assets: Array<{ id: number; name: string; assetType: string; currentValueCents: number }>;
    liabilities: Array<{ id: number; name: string; liabilityType: string; totalBalanceCents: number; interestRate: string | null }>;
    bankBalancesCents: number;
    totalAssetsCents: number;
    totalLiabilitiesCents: number;
    netWorthCents: number;
  } | null>(null);

  // Global / visual alert preferences for Planning
  const [showBannerAlerts, setShowBannerAlerts] = useState<boolean>(() => readBoolPref(BANNER_PREF_KEY, true));
  const [showToastAlerts, setShowToastAlerts] = useState<boolean>(() => readBoolPref(TOAST_PREF_KEY, true));
  const [defaultWarningPct, setDefaultWarningPct] = useState<number>(() => readDefaultWarningPref());
  const [defaultMilestones, setDefaultMilestones] = useState<number[]>(() => readDefaultMilestonesPref());
  const [showAcknowledgedAlerts, setShowAcknowledgedAlerts] = useState(false);

  // Budget form (create / edit)
  const [budgetModal, setBudgetModal] = useState(false);
  const [editingBudgetId, setEditingBudgetId] = useState<number | null>(null);
  const [bCatId, setBCatId] = useState('');
  const [bLimit, setBLimit] = useState('');
  const [bAlertsEnabled, setBAlertsEnabled] = useState(true);
  const [bWarningPct, setBWarningPct] = useState<number>(80);
  const [bMilestones, setBMilestones] = useState<number[]>([50, 70, 100]);
  const [savingBudget, setSavingBudget] = useState(false);

  // Alert Config modal
  const [alertConfigModal, setAlertConfigModal] = useState(false);
  const [cfgBanner, setCfgBanner] = useState(true);
  const [cfgToast, setCfgToast] = useState(true);
  const [cfgWarnPct, setCfgWarnPct] = useState(80);
  const [cfgMilestones, setCfgMilestones] = useState<number[]>([50, 70, 100]);
  const [savingConfig, setSavingConfig] = useState(false);

  // AI Budget Suggestions modal (last 3 months + Gemini)
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiMode, setAiMode] = useState<BudgetGoalMode>('balanced');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiSuggestionsResponse | null>(null);
  const [selectedAiCats, setSelectedAiCats] = useState<Record<number, boolean>>({});
  const [editableAiLimits, setEditableAiLimits] = useState<Record<number, string>>({});
  const [applyingAi, setApplyingAi] = useState(false);

  const [goalModal, setGoalModal] = useState(false);
  const [gName, setGName] = useState('');
  const [gTarget, setGTarget] = useState('');
  const [gDate, setGDate] = useState(`${new Date().getFullYear() + 1}-12-31`);
  const [gDesc, setGDesc] = useState('');

  const [contribGoal, setContribGoal] = useState<Record<string, unknown> | null>(null);
  const [contribAmount, setContribAmount] = useState('');
  const [contribAccId, setContribAccId] = useState('');

  const [ccName, setCcName] = useState('');
  const [ccDesc, setCcDesc] = useState('');

  const [assetName, setAssetName] = useState('');
  const [assetType, setAssetType] = useState('investimento');
  const [assetVal, setAssetVal] = useState('');

  const [liabName, setLiabName] = useState('');
  const [liabType, setLiabType] = useState('financiamento');
  const [liabVal, setLiabVal] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const load = async () => {
    const [b, g, cc, cats, accs, pat] = await Promise.all([
      apiFetch<BudgetRecord[]>(`/api/budgets?month=${month}`),
      apiFetch<Array<Record<string, unknown>>>('/api/goals'),
      apiFetch<Array<{ id: number; name: string; description: string | null; color: string }>>('/api/cost-centers'),
      apiFetch<Array<{ id: number; name: string; type: string }>>('/api/categories'),
      apiFetch<Array<{ id: number; name: string }>>('/api/accounts'),
      apiFetch<typeof patrimony>('/api/patrimony'),
    ]);
    const sortedExpenseCats = sortCategoriesAlphabetical(cats.filter((c) => c.type === 'expense'));
    setBudgets(b);
    setGoals(g);
    setCostCenters(cc);
    setCategories(sortedExpenseCats);
    setAccounts(accs);
    setPatrimony(pat);
    if (sortedExpenseCats[0] && !bCatId) setBCatId(String(sortedExpenseCats[0].id));
    if (accs[0] && !contribAccId) setContribAccId(String(accs[0].id));
  };

  useEffect(() => {
    void load();
  }, [month, realtimeTick]);

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const buildThresholdList = (enabled: boolean, warnPct: number, milestones: number[]): number[] => {
    if (!enabled) return [];
    const safeWarn = Math.min(99, Math.max(10, Math.round(warnPct || 80)));
    const combined = new Set<number>([safeWarn, ...milestones]);
    return Array.from(combined)
      .filter((t) => Number.isFinite(t) && t > 0 && t <= 200)
      .sort((a, b) => a - b);
  };

  const openCreateBudgetModal = () => {
    setEditingBudgetId(null);
    setBCatId(categories[0] ? String(categories[0].id) : '');
    setBLimit('');
    setBAlertsEnabled(true);
    setBWarningPct(defaultWarningPct);
    setBMilestones(defaultMilestones);
    setBudgetModal(true);
  };

  const openEditBudgetModal = (b: BudgetRecord) => {
    setEditingBudgetId(b.id);
    setBCatId(b.categoryId ? String(b.categoryId) : '');
    setBLimit((b.limitCents / 100).toFixed(2).replace('.', ','));
    setBAlertsEnabled(b.alertsEnabled);
    const warn = b.warningThreshold ?? defaultWarningPct;
    setBWarningPct(warn);
    setBMilestones(b.thresholds.filter((t) => t !== warn && (t === 50 || t === 70 || t === 100)));
    setBudgetModal(true);
  };

  const openAlertConfigModal = () => {
    setCfgBanner(showBannerAlerts);
    setCfgToast(showToastAlerts);
    setCfgWarnPct(defaultWarningPct);
    setCfgMilestones(defaultMilestones);
    setAlertConfigModal(true);
  };

  const persistAlertPreferences = () => {
    localStorage.setItem(BANNER_PREF_KEY, String(cfgBanner));
    localStorage.setItem(TOAST_PREF_KEY, String(cfgToast));
    localStorage.setItem(DEFAULT_WARN_PREF_KEY, String(cfgWarnPct));
    localStorage.setItem(DEFAULT_MILESTONES_PREF_KEY, JSON.stringify(cfgMilestones));
    setShowBannerAlerts(cfgBanner);
    setShowToastAlerts(cfgToast);
    setDefaultWarningPct(cfgWarnPct);
    setDefaultMilestones(cfgMilestones);
  };

  const handleAcknowledgeAlert = async (budgetId: number) => {
    try {
      await apiFetch(`/api/budgets/${budgetId}/acknowledge`, { method: 'POST', body: JSON.stringify({}) });
      notifyToast('Alerta confirmado', 'A notificação foi marcada como ciente.', 'success');
      void load();
    } catch (err) {
      notifyToast('Erro ao confirmar alerta', (err as Error).message, 'error');
    }
  };

  const fetchAiSuggestions = async (modeOverride?: BudgetGoalMode) => {
    const modeToUse = modeOverride ?? aiMode;
    setAiLoading(true);
    setAiError(null);
    try {
      const data = await apiFetch<AiSuggestionsResponse>('/api/budgets/ai-suggestions', {
        method: 'POST',
        body: JSON.stringify({ month, goalMode: modeToUse }),
      });
      setAiResult(data);
      const nextSelected: Record<number, boolean> = {};
      const nextLimits: Record<number, string> = {};
      for (const s of data.suggestions) {
        nextSelected[s.categoryId] = true;
        nextLimits[s.categoryId] = (s.suggestedLimitCents / 100).toFixed(2).replace('.', ',');
      }
      setSelectedAiCats(nextSelected);
      setEditableAiLimits(nextLimits);
    } catch (err) {
      setAiError((err as Error).message || 'Não foi possível gerar sugestões de orçamento.');
    } finally {
      setAiLoading(false);
    }
  };

  const openAiSuggestionsModal = () => {
    setAiModalOpen(true);
    void fetchAiSuggestions(aiMode);
  };

  const handleApplyAiSuggestions = async () => {
    if (!aiResult) return;
    const chosen = aiResult.suggestions
      .filter((s) => selectedAiCats[s.categoryId])
      .map((s) => ({
        categoryId: s.categoryId,
        limitCents: parseCurrencyToCents(editableAiLimits[s.categoryId] || '0'),
      }))
      .filter((item) => item.limitCents > 0);

    if (chosen.length === 0) {
      notifyToast('Nenhuma categoria selecionada', 'Marque ao menos uma categoria com limite válido.', 'error');
      return;
    }

    setApplyingAi(true);
    try {
      const alertThresholds = buildThresholdList(true, defaultWarningPct, defaultMilestones);
      const res = await apiFetch<{ createdCount: number; updatedCount: number }>('/api/budgets/apply-suggestions', {
        method: 'POST',
        body: JSON.stringify({
          month,
          items: chosen,
          alertThresholds,
        }),
      });
      setAiModalOpen(false);
      notifyToast(
        'Limites aplicados ao orçamento',
        `${res.createdCount} criados e ${res.updatedCount} atualizados com alerta de ${defaultWarningPct}%.`,
        'success'
      );
      void load();
    } catch (err) {
      notifyToast('Erro ao aplicar sugestões', (err as Error).message, 'error');
    } finally {
      setApplyingAi(false);
    }
  };

  const activeAlertBudgets = budgets.filter(
    (b) => b.alertsEnabled && (b.isWarning || b.isExceeded || b.hasUnacknowledgedAlert)
  );
  const unacknowledgedAlertBudgets = activeAlertBudgets.filter(
    (b) => b.hasUnacknowledgedAlert || (b.latestAlert === null && (b.isWarning || b.isExceeded))
  );
  const visibleAlertBudgets = showAcknowledgedAlerts ? activeAlertBudgets : unacknowledgedAlertBudgets;
  const acknowledgedCount = Math.max(0, activeAlertBudgets.length - unacknowledgedAlertBudgets.length);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Planejamento, Metas & Patrimônio
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Orçamentos com alertas inteligentes, metas de economia, centros de custo e balanço patrimonial
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
          {[
            { id: 'budgets', label: 'Orçamento' },
            { id: 'goals', label: 'Metas financeiras' },
            { id: 'cost_centers', label: 'Centros de custos' },
            { id: 'patrimony', label: 'Patrimônio & Economia' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                tab === t.id
                  ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'budgets' && (
          <div className="flex flex-wrap items-center gap-2">
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={`${inputCls} py-1.5 text-xs w-40`} />
            <Button size="sm" variant="gold" onClick={openAiSuggestionsModal}>
              <BarChart3 className="w-4 h-4" />
              Sugestão inteligente
            </Button>
            <Button size="sm" variant="secondary" onClick={openAlertConfigModal}>
              <Bell className="w-4 h-4" />
              Configurar alertas
            </Button>
            <Button size="sm" onClick={openCreateBudgetModal}>
              <Plus className="w-4 h-4" />
              Novo limite
            </Button>
          </div>
        )}

        {tab === 'goals' && (
          <Button size="sm" onClick={() => setGoalModal(true)}>
            <Plus className="w-4 h-4" />
            Nova meta
          </Button>
        )}
      </div>

      {tab === 'budgets' && (
        <div className="space-y-5">
          {/* Central de Notificações de Limite de Orçamento */}
          {showBannerAlerts && visibleAlertBudgets.length > 0 && (
            <Card className="overflow-hidden border-amber-300 dark:border-amber-700/70">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-amber-50/80 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-800/50">
                <div className="flex items-center gap-2.5">
                  <BellRing className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <div>
                    <h2 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
                      Notificações de Limite de Orçamento
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {visibleAlertBudgets.length}{' '}
                      {visibleAlertBudgets.length === 1 ? 'categoria atingiu' : 'categorias atingiram'} o limite configurado para alertas visuais
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {acknowledgedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAcknowledgedAlerts((v) => !v)}
                      className="text-xs font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                    >
                      {showAcknowledgedAlerts ? 'Ocultar confirmados' : `Ver confirmados (${acknowledgedCount})`}
                    </button>
                  )}
                  <Button size="sm" variant="secondary" onClick={openAlertConfigModal}>
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Regras de alerta
                  </Button>
                </div>
              </div>

              <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {visibleAlertBudgets.map((b) => {
                  const catName = b.categoryId ? catMap.get(Number(b.categoryId)) || 'Categoria' : 'Orçamento Geral';
                  const warnTarget = b.warningThreshold ?? 80;
                  const isAck = !b.hasUnacknowledgedAlert && b.latestAlert !== null;
                  return (
                    <div
                      key={`alert-${b.id}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 bg-white dark:bg-[#19262E]"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <AlertTriangle
                          className={`w-4 h-4 mt-0.5 shrink-0 ${
                            b.isExceeded ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#142B35] dark:text-white">{catName}</span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span
                              className={`text-xs font-semibold font-mono-tabular ${
                                b.isExceeded ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {b.isExceeded
                                ? `Limite ultrapassado (${b.percentUsed}%)`
                                : `Alerta visual (${b.percentUsed}% · gatilho ${warnTarget}%)`}
                            </span>
                            {isAck && (
                              <>
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                                <span className="text-xs text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Confirmado
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-tabular">
                            Gasto de {formatBRL(b.spentCents)} sobre limite de {formatBRL(b.limitCents)}{' '}
                            {b.remainingCents < 0
                              ? `(excedido em ${formatBRL(Math.abs(b.remainingCents))})`
                              : `(restam ${formatBRL(b.remainingCents)})`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button size="sm" variant="secondary" onClick={() => openEditBudgetModal(b)}>
                          Ajustar limite
                        </Button>
                        {!isAck && (
                          <Button size="sm" variant="gold" onClick={() => void handleAcknowledgeAlert(b.id)}>
                            Confirmar
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {(!showBannerAlerts || (unacknowledgedAlertBudgets.length === 0 && acknowledgedCount > 0)) && budgets.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#19262E] text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2">
                {showBannerAlerts ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <BellOff className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span>
                  {!showBannerAlerts
                    ? 'O painel automático de alertas visuais no Planejamento está pausado.'
                    : `${acknowledgedCount} ${acknowledgedCount === 1 ? 'alerta de orçamento confirmado' : 'alertas de orçamento confirmados'} neste mês.`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                {showBannerAlerts && acknowledgedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAcknowledgedAlerts((v) => !v)}
                    className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                  >
                    {showAcknowledgedAlerts ? 'Ocultar histórico' : 'Ver alertas confirmados'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={openAlertConfigModal}
                  className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                >
                  Configurar alertas
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {budgets.map((b) => {
              const pct = Number(b.percentUsed || 0);
              const isWarning = Boolean(b.isWarning);
              const isExceeded = Boolean(b.isExceeded);
              const warnPct = b.warningThreshold;
              const cardBorder = isExceeded
                ? 'border-rose-300 dark:border-rose-700/70'
                : isWarning
                ? 'border-amber-300 dark:border-amber-700/70'
                : '';

              return (
                <Card key={String(b.id)} className={`p-5 space-y-3.5 ${cardBorder}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#142B35] dark:text-white truncate">
                        {b.categoryId ? catMap.get(Number(b.categoryId)) || 'Categoria' : 'Orçamento Geral'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Utilizado: <strong className="font-mono-tabular text-[#303A40] dark:text-slate-200">{formatBRL(Number(b.spentCents))}</strong> de{' '}
                        <strong className="font-mono-tabular text-[#303A40] dark:text-slate-200">{formatBRL(Number(b.limitCents))}</strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-sm font-display font-bold font-mono-tabular mr-1 ${
                          isExceeded
                            ? 'text-rose-600 dark:text-rose-400'
                            : isWarning
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {pct}%
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditBudgetModal(b)}
                        title="Editar limite e configurar alertas visuais"
                        aria-label="Editar limite e alertas"
                        className="p-1.5 rounded-md text-slate-500 hover:text-[#142B35] hover:bg-slate-100 dark:text-slate-400 dark:hover:text-[#D6B45B] dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/budgets/${b.id}`, { method: 'DELETE' });
                          void load();
                        }}
                        title="Excluir orçamento"
                        aria-label="Excluir orçamento"
                        className="p-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Barra de progresso com marcador visual do gatilho de alerta */}
                  <div className="relative h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-visible">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isExceeded
                          ? 'bg-rose-600'
                          : isWarning
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                    {b.alertsEnabled && warnPct !== null && warnPct > 0 && warnPct < 100 && (
                      <div
                        title={`Alerta visual configurado em ${warnPct}%`}
                        className="absolute top-1/2 -translate-y-1/2 w-0.5 h-4 bg-[#142B35] dark:bg-[#D6B45B] rounded-full"
                        style={{ left: `${warnPct}%` }}
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <div className="flex flex-wrap items-center gap-2">
                      <span>
                        {b.remainingCents < 0 ? 'Excedido em: ' : 'Restante: '}
                        <strong className={`font-mono-tabular ${b.remainingCents < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                          {formatBRL(Math.abs(Number(b.remainingCents)))}
                        </strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        {b.alertsEnabled ? (
                          <>
                            <Bell className="w-3 h-3 text-[#D6B45B]" />
                            {warnPct !== null ? `Alerta em ${warnPct}%` : 'Alerta em 100%'}
                          </>
                        ) : (
                          <>
                            <BellOff className="w-3 h-3 text-slate-400" />
                            Alertas desativados
                          </>
                        )}
                      </span>
                    </div>

                    {(isWarning || isExceeded) && (
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isExceeded ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {isExceeded
                            ? 'Limite ultrapassado!'
                            : `Atingiu ${pct}% (gatilho ${warnPct ?? 80}%)`}
                        </span>
                        {b.hasUnacknowledgedAlert && (
                          <button
                            type="button"
                            onClick={() => void handleAcknowledgeAlert(b.id)}
                            className="text-xs font-semibold text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                          >
                            Confirmar
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
            {budgets.length === 0 && (
              <Card className="p-8 col-span-full text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Nenhum orçamento definido para {month}.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="gold" onClick={openAiSuggestionsModal}>
                    <BarChart3 className="w-4 h-4" />
                    Sugerir com base nos últimos 3 meses
                  </Button>
                  <Button size="sm" onClick={openCreateBudgetModal}>
                    <Plus className="w-4 h-4" />
                    Definir primeiro limite
                  </Button>
                </div>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'goals' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goals.map((g) => {
            const pct = Number(g.progressPercent || 0);
            const remaining = Math.max(0, Number(g.targetAmountCents) - Number(g.currentAmountCents));
            return (
              <Card key={String(g.id)} className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-[#D6B45B]/15 text-[#142B35] dark:text-[#D6B45B]">
                      <Target className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-semibold text-[#142B35] dark:text-white">{String(g.name)}</p>
                      <p className="text-xs text-slate-500">
                        Meta: {formatDateBR(String(g.targetDate))} · {pct}% concluída
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/goals/${g.id}`, { method: 'DELETE' });
                      void load();
                    }}
                    className="p-1 text-rose-500 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-[#D6B45B]" style={{ width: `${Math.min(100, pct)}%` }} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-slate-400">Acumulado: </span>
                    <strong className="font-mono-tabular text-[#142B35] dark:text-white">
                      {formatBRL(Number(g.currentAmountCents))}
                    </strong>
                    <span className="text-slate-400"> / {formatBRL(Number(g.targetAmountCents))}</span>
                    {remaining > 0 && (
                      <span className="block text-[11px] text-slate-400">
                        Faltam {formatBRL(remaining)}
                      </span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="gold"
                    onClick={() => {
                      setContribGoal(g);
                      setContribAmount('');
                    }}
                  >
                    Registrar aporte
                  </Button>
                </div>
              </Card>
            );
          })}
          {goals.length === 0 && (
            <Card className="p-8 col-span-full text-center text-xs text-slate-400">
              Nenhuma meta financeira criada ainda.
            </Card>
          )}
        </div>
      )}

      {tab === 'cost_centers' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="p-5 space-y-4">
            <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
              Novo Centro de Custo
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await apiFetch('/api/cost-centers', {
                  method: 'POST',
                  body: JSON.stringify({ name: ccName, description: ccDesc }),
                });
                setCcName('');
                setCcDesc('');
                notifyToast('Centro de custo criado', undefined, 'success');
                void load();
              }}
              className="space-y-3"
            >
              <div>
                <label className={labelCls}>Nome</label>
                <input required value={ccName} onChange={(e) => setCcName(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Descrição</label>
                <input value={ccDesc} onChange={(e) => setCcDesc(e.target.value)} className={inputCls} />
              </div>
              <Button type="submit" className="w-full">
                Adicionar centro de custo
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-2 divide-y divide-slate-100 dark:divide-slate-800">
            {costCenters.map((cc) => (
              <div key={cc.id} className="flex items-center justify-between px-5 py-3.5">
                <div>
                  <p className="font-medium text-sm text-[#142B35] dark:text-white">{cc.name}</p>
                  {cc.description && <p className="text-xs text-slate-500">{cc.description}</p>}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/cost-centers/${cc.id}`, { method: 'DELETE' });
                    void load();
                  }}
                  className="p-1.5 text-rose-500 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </Card>
        </div>
      )}

      {tab === 'patrimony' && patrimony && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="p-5">
              <span className="text-xs text-slate-500">Total de Ativos (inclui contas)</span>
              <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1">
                {formatBRL(patrimony.totalAssetsCents)}
              </p>
              <span className="text-[11px] text-slate-400">
                Saldos bancários: {formatBRL(patrimony.bankBalancesCents)}
              </span>
            </Card>
            <Card className="p-5">
              <span className="text-xs text-slate-500">Total de Passivos</span>
              <p className="text-2xl font-display font-bold font-mono-tabular text-rose-600 dark:text-rose-400 mt-1">
                {formatBRL(patrimony.totalLiabilitiesCents)}
              </p>
              <span className="text-[11px] text-slate-400">Financiamentos, empréstimos e dívidas</span>
            </Card>
            <Card className="p-5">
              <span className="text-xs text-slate-500 inline-flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5 text-[#D6B45B]" />
                Patrimônio Líquido
              </span>
              <p className="text-2xl font-display font-bold font-mono-tabular text-[#142B35] dark:text-[#D6B45B] mt-1">
                {formatBRL(patrimony.netWorthCents)}
              </p>
              <span className="text-[11px] text-slate-400">Ativos menos passivos</span>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Ativos & Investimentos
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/assets', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: assetName,
                      assetType,
                      currentValueCents: parseCurrencyToCents(assetVal),
                    }),
                  });
                  setAssetName('');
                  setAssetVal('');
                  void load();
                }}
                className="grid grid-cols-1 sm:grid-cols-4 gap-2"
              >
                <input required placeholder="Ex: Tesouro Selic" value={assetName} onChange={(e) => setAssetName(e.target.value)} className={`${inputCls} sm:col-span-2`} />
                <select value={assetType} onChange={(e) => setAssetType(e.target.value)} className={inputCls}>
                  <option value="investimento">Investimento</option>
                  <option value="aplicacao">Aplicação</option>
                  <option value="imovel">Imóvel</option>
                  <option value="veiculo">Veículo</option>
                  <option value="outro">Outro</option>
                </select>
                <div className="flex gap-1">
                  <input required placeholder="Valor" value={assetVal} onChange={(e) => setAssetVal(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                  <Button type="submit" size="sm">
                    +
                  </Button>
                </div>
              </form>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {patrimony.assets.map((a) => (
                  <div key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-[#142B35] dark:text-white">{a.name}</p>
                      <p className="text-xs text-slate-400">{a.assetType}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-semibold text-emerald-600">
                        {formatBRL(a.currentValueCents)}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/assets/${a.id}`, { method: 'DELETE' });
                          void load();
                        }}
                        className="text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-4">
              <h3 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Passivos & Financiamentos
              </h3>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await apiFetch('/api/liabilities', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: liabName,
                      liabilityType: liabType,
                      totalBalanceCents: parseCurrencyToCents(liabVal),
                    }),
                  });
                  setLiabName('');
                  setLiabVal('');
                  void load();
                }}
                className="grid grid-cols-1 sm:grid-cols-4 gap-2"
              >
                <input required placeholder="Ex: Financiamento" value={liabName} onChange={(e) => setLiabName(e.target.value)} className={`${inputCls} sm:col-span-2`} />
                <select value={liabType} onChange={(e) => setLiabType(e.target.value)} className={inputCls}>
                  <option value="financiamento">Financiamento</option>
                  <option value="emprestimo">Empréstimo</option>
                  <option value="divida">Dívida</option>
                  <option value="outro">Outro</option>
                </select>
                <div className="flex gap-1">
                  <input required placeholder="Saldo" value={liabVal} onChange={(e) => setLiabVal(e.target.value)} className={`${inputCls} font-mono-tabular`} />
                  <Button type="submit" size="sm">
                    +
                  </Button>
                </div>
              </form>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {patrimony.liabilities.map((l) => (
                  <div key={l.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <p className="font-medium text-[#142B35] dark:text-white">{l.name}</p>
                      <p className="text-xs text-slate-400">{l.liabilityType}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tabular font-semibold text-rose-600">
                        {formatBRL(l.totalBalanceCents)}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/liabilities/${l.id}`, { method: 'DELETE' });
                          void load();
                        }}
                        className="text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* Modals */}
      <Modal
        open={budgetModal}
        onClose={() => setBudgetModal(false)}
        title={editingBudgetId ? 'Editar Limite e Alertas de Orçamento' : 'Definir Limite de Orçamento'}
        subtitle="Configure o valor máximo mensal e quando exibir alertas visuais por categoria."
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const limitCents = parseCurrencyToCents(bLimit);
            if (limitCents <= 0) {
              notifyToast('Valor inválido', 'Informe um limite mensal maior que zero.', 'error');
              return;
            }
            setSavingBudget(true);
            try {
              const alertThresholds = buildThresholdList(bAlertsEnabled, bWarningPct, bMilestones);
              if (editingBudgetId) {
                await apiFetch(`/api/budgets/${editingBudgetId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    categoryId: bCatId ? Number(bCatId) : null,
                    limitCents,
                    alertThresholds,
                  }),
                });
                notifyToast('Orçamento atualizado', 'Limite e alertas visuais salvos.', 'success');
              } else {
                await apiFetch('/api/budgets', {
                  method: 'POST',
                  body: JSON.stringify({
                    month,
                    categoryId: bCatId ? Number(bCatId) : null,
                    limitCents,
                    alertThresholds,
                  }),
                });
                notifyToast('Orçamento salvo', 'Monitoramento de limite ativado.', 'success');
              }
              setBudgetModal(false);
              setEditingBudgetId(null);
              setBLimit('');
              void load();
            } catch (err) {
              notifyToast('Erro ao salvar orçamento', (err as Error).message, 'error');
            } finally {
              setSavingBudget(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className={labelCls}>Categoria</label>
            <select value={bCatId} onChange={(e) => setBCatId(e.target.value)} className={inputCls}>
              <option value="">Orçamento Geral</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Limite mensal (R$)</label>
            <input
              required
              value={bLimit}
              onChange={(e) => setBLimit(e.target.value)}
              placeholder="1500,00"
              className={`${inputCls} font-mono-tabular`}
            />
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="text-sm font-medium text-[#142B35] dark:text-white block">
                  Alertas visuais de limite
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Destaca a categoria no Planejamento e envia notificação ao atingir o percentual
                </span>
              </div>
              <input
                type="checkbox"
                checked={bAlertsEnabled}
                onChange={(e) => setBAlertsEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#142B35] dark:accent-[#D6B45B] cursor-pointer"
              />
            </label>

            {bAlertsEnabled && (
              <div className="space-y-3 pt-1">
                <div>
                  <label className={labelCls}>Percentual para alerta visual de atenção (%)</label>
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    {[70, 75, 80, 85, 90].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBWarningPct(preset)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                          bWarningPct === preset
                            ? 'bg-[#142B35] text-white border-[#142B35] dark:bg-[#D6B45B] dark:text-[#142B35] dark:border-[#D6B45B]'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {preset}%{preset === 80 ? ' (Padrão)' : ''}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={10}
                      max={99}
                      value={bWarningPct}
                      onChange={(e) => setBWarningPct(Math.min(99, Math.max(10, Number(e.target.value) || 80)))}
                      className={`${inputCls} w-28 font-mono-tabular`}
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {parseCurrencyToCents(bLimit) > 0
                        ? `Dispara alerta ao atingir ${formatBRL(
                            Math.round((parseCurrencyToCents(bLimit) * bWarningPct) / 100)
                          )}`
                        : 'Informe o limite acima para visualizar o valor de disparo'}
                    </span>
                  </div>
                </div>

                <div>
                  <label className={labelCls}>Marcos adicionais de acompanhamento</label>
                  <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300">
                    {[
                      { val: 50, label: '50% (Metade)' },
                      { val: 70, label: '70% (Atenção prévia)' },
                      { val: 100, label: '100% (Limite esgotado)' },
                    ].map((m) => (
                      <label key={m.val} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={bMilestones.includes(m.val)}
                          onChange={(e) =>
                            setBMilestones((prev) =>
                              e.target.checked ? [...prev, m.val] : prev.filter((x) => x !== m.val)
                            )
                          }
                          className="accent-[#142B35] dark:accent-[#D6B45B]"
                        />
                        <span>{m.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setBudgetModal(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingBudget}>
              {savingBudget ? 'Salvando...' : editingBudgetId ? 'Atualizar orçamento' : 'Salvar orçamento'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={alertConfigModal}
        onClose={() => setAlertConfigModal(false)}
        title="Configurar Alertas Visuais de Orçamento"
        subtitle="Defina o comportamento padrão das notificações de limite no Planejamento."
      >
        <div className="space-y-4">
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            <label className="flex items-center justify-between gap-3 p-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#142B35] dark:text-white">
                  Painel de alertas visuais no Planejamento
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Exibe destaque imediato no topo da aba Orçamento quando uma categoria atingir o gatilho
                </p>
              </div>
              <input
                type="checkbox"
                checked={cfgBanner}
                onChange={(e) => setCfgBanner(e.target.checked)}
                className="w-4 h-4 accent-[#142B35] dark:accent-[#D6B45B] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3.5 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#142B35] dark:text-white">
                  Notificação instantânea na tela (toast)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Mostra aviso flutuante assim que uma despesa ou compra no cartão cruzar o limite configurado
                </p>
              </div>
              <input
                type="checkbox"
                checked={cfgToast}
                onChange={(e) => setCfgToast(e.target.checked)}
                className="w-4 h-4 accent-[#142B35] dark:accent-[#D6B45B] cursor-pointer"
              />
            </label>
          </div>

          <div>
            <label className={labelCls}>Gatilho padrão de alerta visual (%)</label>
            <div className="flex flex-wrap items-center gap-1.5 mb-2">
              {[70, 75, 80, 85, 90].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCfgWarnPct(preset)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                    cfgWarnPct === preset
                      ? 'bg-[#142B35] text-white border-[#142B35] dark:bg-[#D6B45B] dark:text-[#142B35] dark:border-[#D6B45B]'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700'
                  }`}
                >
                  {preset}%{preset === 80 ? ' (Recomendado)' : ''}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={10}
              max={99}
              value={cfgWarnPct}
              onChange={(e) => setCfgWarnPct(Math.min(99, Math.max(10, Number(e.target.value) || 80)))}
              className={`${inputCls} w-28 font-mono-tabular`}
            />
          </div>

          <div>
            <label className={labelCls}>Marcos adicionais padrão</label>
            <div className="flex flex-wrap gap-3 text-xs text-slate-600 dark:text-slate-300">
              {[
                { val: 50, label: '50%' },
                { val: 70, label: '70%' },
                { val: 100, label: '100% (Limite esgotado)' },
              ].map((m) => (
                <label key={m.val} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgMilestones.includes(m.val)}
                    onChange={(e) =>
                      setCfgMilestones((prev) =>
                        e.target.checked ? [...prev, m.val] : prev.filter((x) => x !== m.val)
                      )
                    }
                    className="accent-[#142B35] dark:accent-[#D6B45B]"
                  />
                  <span>{m.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <Button type="button" variant="secondary" onClick={() => setAlertConfigModal(false)}>
              Cancelar
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={savingConfig}
              onClick={() => {
                persistAlertPreferences();
                setAlertConfigModal(false);
                notifyToast('Preferências salvas', `Novos orçamentos usarão alerta de ${cfgWarnPct}%.`, 'success');
              }}
            >
              Salvar como padrão
            </Button>
            <Button
              type="button"
              disabled={savingConfig || budgets.length === 0}
              onClick={async () => {
                setSavingConfig(true);
                try {
                  persistAlertPreferences();
                  const alertThresholds = buildThresholdList(true, cfgWarnPct, cfgMilestones);
                  await apiFetch('/api/budgets/bulk-alerts', {
                    method: 'PATCH',
                    body: JSON.stringify({ month, alertThresholds }),
                  });
                  setAlertConfigModal(false);
                  notifyToast(
                    'Alertas aplicados ao mês',
                    `Todas as categorias de ${month} agora alertam em ${cfgWarnPct}%.`,
                    'success'
                  );
                  void load();
                } catch (err) {
                  notifyToast('Erro ao aplicar regras', (err as Error).message, 'error');
                } finally {
                  setSavingConfig(false);
                }
              }}
            >
              {savingConfig ? 'Aplicando...' : `Aplicar a ${month}`}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title={`Sugestão de Orçamento · ${month}`}
        subtitle="Análise dos padrões de gastos dos últimos 3 meses com recomendações personalizadas para cada categoria."
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {[
                { id: 'balanced', label: 'Equilibrado' },
                { id: 'economy', label: 'Economia (-10% a -15%)' },
                { id: 'conservative', label: 'Conservador (+margem)' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={aiLoading}
                  onClick={() => {
                    const nextMode = m.id as BudgetGoalMode;
                    setAiMode(nextMode);
                    void fetchAiSuggestions(nextMode);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    aiMode === m.id
                      ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-[#142B35] dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <Button size="sm" variant="secondary" disabled={aiLoading} onClick={() => void fetchAiSuggestions()}>
              <RefreshCw className={`w-3.5 h-3.5 ${aiLoading ? 'animate-spin' : ''}`} />
              {aiLoading ? 'Analisando...' : 'Reanalisar'}
            </Button>
          </div>

          {aiLoading && (
            <div className="space-y-3 py-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Analisando seu histórico de lançamentos e compras no cartão dos últimos 3 meses...
              </p>
              <div className="space-y-2">
                {[1, 2, 3, 4].map((row) => (
                  <div
                    key={row}
                    className="h-16 rounded-lg bg-slate-100 dark:bg-slate-800/70 animate-pulse"
                  />
                ))}
              </div>
            </div>
          )}

          {!aiLoading && aiError && (
            <div className="p-4 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 mt-0.5 shrink-0" />
                <div className="text-sm text-rose-800 dark:text-rose-200">{aiError}</div>
              </div>
              <div className="flex justify-end">
                <Button size="sm" variant="secondary" onClick={() => void fetchAiSuggestions()}>
                  Tentar novamente
                </Button>
              </div>
            </div>
          )}

          {!aiLoading && !aiError && aiResult && (
            <>
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#121C22] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Meses analisados:{' '}
                    <strong className="text-[#142B35] dark:text-white font-mono-tabular">
                      {aiResult.analyzedMonths.join(' · ')}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono-tabular">
                    <span>
                      Gasto médio mensal:{' '}
                      <strong className="text-[#142B35] dark:text-white">
                        {formatBRL(aiResult.avgMonthlySpentCents)}
                      </strong>
                    </span>
                    {aiResult.avgMonthlyIncomeCents > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Receita média:{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {formatBRL(aiResult.avgMonthlyIncomeCents)}
                          </strong>
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <p className="text-sm text-[#303A40] dark:text-slate-200 leading-relaxed">
                  {aiResult.overallSummary}
                </p>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {aiResult.suggestions.filter((s) => selectedAiCats[s.categoryId]).length} de{' '}
                  {aiResult.suggestions.length} categorias selecionadas
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<number, boolean> = {};
                      for (const s of aiResult.suggestions) next[s.categoryId] = true;
                      setSelectedAiCats(next);
                    }}
                    className="font-medium text-[#142B35] dark:text-[#D6B45B] hover:underline cursor-pointer"
                  >
                    Selecionar todas
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedAiCats({})}
                    className="font-medium text-slate-500 hover:underline cursor-pointer"
                  >
                    Limpar seleção
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-[42vh] overflow-y-auto">
                {aiResult.suggestions.map((s) => {
                  const isChecked = Boolean(selectedAiCats[s.categoryId]);
                  const TrendIcon =
                    s.trend === 'alta' ? ArrowUpRight : s.trend === 'queda' ? ArrowDownRight : Minus;
                  const trendColor =
                    s.trend === 'alta'
                      ? 'text-rose-600 dark:text-rose-400'
                      : s.trend === 'queda'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400';
                  const trendLabel =
                    s.trend === 'alta'
                      ? 'Em alta'
                      : s.trend === 'queda'
                      ? 'Em queda'
                      : s.trend === 'sem_historico'
                      ? 'Sem histórico'
                      : 'Estável';
                  const priorityLabel =
                    s.priority === 'essencial'
                      ? 'Essencial'
                      : s.priority === 'controlar'
                      ? 'Controlar gastos'
                      : 'Otimizar';

                  return (
                    <div
                      key={s.categoryId}
                      className={`p-4 transition-colors ${
                        isChecked ? 'bg-white dark:bg-[#19262E]' : 'bg-slate-50/70 dark:bg-[#121C22]/60 opacity-75'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <label className="flex items-start gap-3 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) =>
                              setSelectedAiCats((prev) => ({ ...prev, [s.categoryId]: e.target.checked }))
                            }
                            className="mt-1 w-4 h-4 accent-[#142B35] dark:accent-[#D6B45B] cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-sm">
                              <span className="font-semibold text-[#142B35] dark:text-white">
                                {s.categoryName}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                              <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${trendColor}`}>
                                <TrendIcon className="w-3.5 h-3.5" />
                                {trendLabel}
                              </span>
                              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                                ·
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">{priorityLabel}</span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                              <span>
                                Média 3 meses:{' '}
                                <strong className="text-[#303A40] dark:text-slate-200">
                                  {formatBRL(s.average3MonthsCents)}
                                </strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {s.monthlyCents
                                  .map((m) => `${m.month.slice(5)}: ${formatBRL(m.spentCents)}`)
                                  .join(' / ')}
                              </span>
                            </div>

                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {s.rationale}
                            </p>
                          </div>
                        </label>

                        <div className="sm:w-44 shrink-0 space-y-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {s.currentLimitCents !== null
                              ? `Sugerido (atual ${formatBRL(s.currentLimitCents)})`
                              : 'Limite sugerido (R$)'}
                          </label>
                          <input
                            value={editableAiLimits[s.categoryId] ?? ''}
                            onChange={(e) =>
                              setEditableAiLimits((prev) => ({ ...prev, [s.categoryId]: e.target.value }))
                            }
                            disabled={!isChecked}
                            className={`${inputCls} py-1.5 text-sm font-mono-tabular text-right`}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Total selecionado:{' '}
                  <strong className="text-sm font-mono-tabular text-[#142B35] dark:text-white">
                    {formatBRL(
                      aiResult.suggestions
                        .filter((s) => selectedAiCats[s.categoryId])
                        .reduce(
                          (sum, s) => sum + parseCurrencyToCents(editableAiLimits[s.categoryId] || '0'),
                          0
                        )
                    )}
                  </strong>
                  <span className="ml-2">· Alerta visual padrão em {defaultWarningPct}%</span>
                </div>

                <div className="flex items-center gap-2">
                  <Button type="button" variant="secondary" onClick={() => setAiModalOpen(false)}>
                    Fechar
                  </Button>
                  <Button
                    type="button"
                    variant="gold"
                    disabled={
                      applyingAi ||
                      aiResult.suggestions.filter((s) => selectedAiCats[s.categoryId]).length === 0
                    }
                    onClick={() => void handleApplyAiSuggestions()}
                  >
                    {applyingAi
                      ? 'Aplicando...'
                      : `Aplicar selecionados (${
                          aiResult.suggestions.filter((s) => selectedAiCats[s.categoryId]).length
                        })`}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={goalModal} onClose={() => setGoalModal(false)} title="Nova Meta Financeira">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await apiFetch('/api/goals', {
              method: 'POST',
              body: JSON.stringify({
                name: gName,
                targetAmountCents: parseCurrencyToCents(gTarget),
                targetDate: gDate,
                description: gDesc,
              }),
            });
            setGoalModal(false);
            setGName('');
            setGTarget('');
            notifyToast('Meta criada', gName, 'success');
            void load();
          }}
          className="space-y-4"
        >
          <div>
            <label className={labelCls}>Nome da meta</label>
            <input required value={gName} onChange={(e) => setGName(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Valor desejado (R$)</label>
              <input required value={gTarget} onChange={(e) => setGTarget(e.target.value)} className={`${inputCls} font-mono-tabular`} />
            </div>
            <div>
              <label className={labelCls}>Data prevista</label>
              <input type="date" value={gDate} onChange={(e) => setGDate(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls}>Descrição</label>
            <textarea rows={2} value={gDesc} onChange={(e) => setGDesc(e.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGoalModal(false)}>
              Cancelar
            </Button>
            <Button type="submit">Criar meta</Button>
          </div>
        </form>
      </Modal>

      <Modal open={contribGoal !== null} onClose={() => setContribGoal(null)} title={`Aporte em: ${String(contribGoal?.name || '')}`}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!contribGoal) return;
            await apiFetch(`/api/goals/${contribGoal.id}/contribute`, {
              method: 'POST',
              body: JSON.stringify({
                amountCents: parseCurrencyToCents(contribAmount),
                accountId: contribAccId ? Number(contribAccId) : null,
                contributionDate: todayISO(),
              }),
            });
            setContribGoal(null);
            notifyToast('Aporte registrado!', undefined, 'success');
            void load();
          }}
          className="space-y-4"
        >
          <div>
            <label className={labelCls}>Valor do aporte (R$)</label>
            <input required value={contribAmount} onChange={(e) => setContribAmount(e.target.value)} className={`${inputCls} font-mono-tabular`} />
          </div>
          <div>
            <label className={labelCls}>Conta de origem (opcional)</label>
            <select value={contribAccId} onChange={(e) => setContribAccId(e.target.value)} className={inputCls}>
              <option value="">Sem vínculo de conta</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setContribGoal(null)}>
              Cancelar
            </Button>
            <Button type="submit">Confirmar aporte</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
