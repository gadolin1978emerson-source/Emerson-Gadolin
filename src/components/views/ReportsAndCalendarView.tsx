import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Plus, Printer } from 'lucide-react';
import { apiFetch, currentMonthISO, formatBRL, formatDateBR } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Button, Card, inputCls } from '../ui/Primitives.tsx';
import type { QuickActionKind } from '../modals/QuickTransactionModal.tsx';

interface DreData {
  year: string;
  incomeRows: Array<{ categoryName: string; months: number[]; totalCents: number }>;
  expenseRows: Array<{ categoryName: string; months: number[]; totalCents: number }>;
  monthlyIncome: number[];
  monthlyExpense: number[];
  monthlyNet: number[];
  totalIncomeCents: number;
  totalExpenseCents: number;
  netResultCents: number;
}

interface CalendarEvent {
  id: string;
  date: string;
  title: string;
  kind: string;
  amountCents: number;
  status?: string;
}

const MONTHS_SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export function ReportsAndCalendarView({
  initialTab = 'dre',
  onQuickAction,
}: {
  initialTab?: 'dre' | 'reports' | 'calendar';
  onQuickAction: (kind: QuickActionKind) => void;
}) {
  const { realtimeTick } = useAuth();
  const [tab, setTab] = useState<'dre' | 'reports' | 'calendar'>(initialTab);
  const [year, setYear] = useState(String(new Date().getUTCFullYear()));
  const [dre, setDre] = useState<DreData | null>(null);

  const [calMonth, setCalMonth] = useState(currentMonthISO());
  const [calEvents, setCalEvents] = useState<CalendarEvent[]>([]);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [calFilter, setCalFilter] = useState('all');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void apiFetch<DreData>(`/api/reports/dre?year=${year}`).then(setDre);
  }, [year, realtimeTick]);

  useEffect(() => {
    void apiFetch<CalendarEvent[]>(`/api/calendar?month=${calMonth}`).then(setCalEvents);
  }, [calMonth, realtimeTick]);

  const exportDreCSV = () => {
    if (!dre) return;
    const header = `Categoria;Tipo;${MONTHS_SHORT.join(';')};Total\n`;
    const rows = [
      ...dre.incomeRows.map((r) => [r.categoryName, 'Receita', ...r.months.map((m) => (m / 100).toFixed(2)), (r.totalCents / 100).toFixed(2)].join(';')),
      ...dre.expenseRows.map((r) => [r.categoryName, 'Despesa', ...r.months.map((m) => (m / 100).toFixed(2)), (r.totalCents / 100).toFixed(2)].join(';')),
    ].join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dre_pessoal_kendyweb_${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Calendar Grid Builder
  const [cy, cm] = calMonth.split('-').map(Number);
  const firstWeekday = new Date(Date.UTC(cy, cm - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
  const calCells: Array<number | null> = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(cy, cm - 1 + delta, 1));
    setCalMonth(dt.toISOString().slice(0, 7));
    setSelectedDay(null);
  };

  const filteredCalEvents = calEvents.filter((e) => (calFilter === 'all' ? true : e.kind === calFilter));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Relatórios, DRE Pessoal & Calendário
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Demonstrativo de resultados anual, exportações gerenciais e agenda de vencimentos
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={exportDreCSV}>
            <Download className="w-4 h-4" />
            Exportar CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            Imprimir
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg w-fit no-print">
        {[
          { id: 'dre', label: 'DRE Pessoal' },
          { id: 'reports', label: 'Análises Gerenciais' },
          { id: 'calendar', label: 'Calendário Financeiro' },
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

      {(tab === 'dre' || tab === 'reports') && dre && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="flex items-center gap-3">
              <span className="text-xs font-medium text-slate-500">Exercício:</span>
              <select value={year} onChange={(e) => setYear(e.target.value)} className={`${inputCls} w-28 py-1.5 text-xs`}>
                {[2024, 2025, 2026, 2027].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="p-5">
              <span className="text-xs text-slate-500">Receitas Totais ({year})</span>
              <p className="text-2xl font-display font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-1">
                {formatBRL(dre.totalIncomeCents)}
              </p>
            </Card>
            <Card className="p-5">
              <span className="text-xs text-slate-500">Despesas Totais ({year})</span>
              <p className="text-2xl font-display font-bold font-mono-tabular text-rose-600 dark:text-rose-400 mt-1">
                {formatBRL(dre.totalExpenseCents)}
              </p>
            </Card>
            <Card className="p-5">
              <span className="text-xs text-slate-500">Resultado Líquido ({year})</span>
              <p
                className={`text-2xl font-display font-bold font-mono-tabular mt-1 ${
                  dre.netResultCents >= 0 ? 'text-[#142B35] dark:text-[#D6B45B]' : 'text-rose-600'
                }`}
              >
                {formatBRL(dre.netResultCents)}
              </p>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Demonstrativo de Resultados Financeiros Pessoais — {year}
              </h2>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 no-print">
                Meses e categorias fixos durante a rolagem
              </span>
            </div>
            <div className="overflow-auto max-h-[68vh] print:max-h-none print:overflow-visible relative">
              <table className="w-full min-w-max border-separate border-spacing-0 text-xs">
                <thead>
                  <tr className="text-left text-slate-600 dark:text-slate-300">
                    <th className="px-4 py-3 font-semibold sticky top-0 left-0 z-30 min-w-[220px] sm:min-w-[260px] bg-slate-50 dark:bg-[#142028] border-b border-r border-slate-200 dark:border-slate-800 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)]">
                      Categoria
                    </th>
                    {MONTHS_SHORT.map((m) => (
                      <th
                        key={m}
                        className="px-3 py-3 font-medium text-right whitespace-nowrap min-w-[104px] sticky top-0 z-20 bg-slate-50 dark:bg-[#142028] border-b border-slate-200 dark:border-slate-800"
                      >
                        {m}
                      </th>
                    ))}
                    <th className="px-4 py-3 font-semibold text-right whitespace-nowrap min-w-[120px] sticky top-0 z-20 bg-slate-50 dark:bg-[#142028] border-b border-l border-slate-200 dark:border-slate-800 text-[#142B35] dark:text-[#D6B45B]">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-semibold text-emerald-700 dark:text-emerald-400">
                    <td className="px-4 py-2.5 sticky left-0 z-10 bg-emerald-50 dark:bg-[#122B24] border-b border-r border-emerald-200/80 dark:border-emerald-900/60 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] whitespace-nowrap">
                      (+) RECEITAS OPERACIONAIS
                    </td>
                    {dre.monthlyIncome.map((val, i) => (
                      <td
                        key={i}
                        className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap bg-emerald-50/60 dark:bg-[#122B24]/60 border-b border-emerald-100 dark:border-emerald-900/40"
                      >
                        {formatBRL(val)}
                      </td>
                    ))}
                    <td className="px-4 py-2.5 text-right font-mono-tabular whitespace-nowrap bg-emerald-50/60 dark:bg-[#122B24]/60 border-b border-l border-emerald-100 dark:border-emerald-900/40">
                      {formatBRL(dre.totalIncomeCents)}
                    </td>
                  </tr>
                  {dre.incomeRows.map((r) => (
                    <tr key={`inc_${r.categoryName}`} className="group hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2 pl-7 text-slate-700 dark:text-slate-300 sticky left-0 z-10 bg-white dark:bg-[#19262E] group-hover:bg-slate-50 dark:group-hover:bg-[#1E2E38] border-b border-r border-slate-100 dark:border-slate-800 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.06)]">
                        {r.categoryName}
                      </td>
                      {r.months.map((m, i) => (
                        <td
                          key={i}
                          className="px-3 py-2 text-right font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap border-b border-slate-100 dark:border-slate-800"
                        >
                          {m > 0 ? formatBRL(m) : '—'}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-mono-tabular font-medium whitespace-nowrap border-b border-l border-slate-100 dark:border-slate-800">
                        {formatBRL(r.totalCents)}
                      </td>
                    </tr>
                  ))}

                  <tr className="font-semibold text-rose-700 dark:text-rose-400">
                    <td className="px-4 py-2.5 sticky left-0 z-10 bg-rose-50 dark:bg-[#2B161C] border-b border-r border-rose-200/80 dark:border-rose-900/60 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] whitespace-nowrap">
                      (-) DESPESAS
                    </td>
                    {dre.monthlyExpense.map((val, i) => (
                      <td
                        key={i}
                        className="px-3 py-2.5 text-right font-mono-tabular whitespace-nowrap bg-rose-50/60 dark:bg-[#2B161C]/60 border-b border-rose-100 dark:border-rose-900/40"
                      >
                        {formatBRL(val)}
                      </td>
                    ))}
                    <td className="px-4 py-2.5 text-right font-mono-tabular whitespace-nowrap bg-rose-50/60 dark:bg-[#2B161C]/60 border-b border-l border-rose-100 dark:border-rose-900/40">
                      {formatBRL(dre.totalExpenseCents)}
                    </td>
                  </tr>
                  {dre.expenseRows.map((r) => (
                    <tr key={`exp_${r.categoryName}`} className="group hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2 pl-7 text-slate-700 dark:text-slate-300 sticky left-0 z-10 bg-white dark:bg-[#19262E] group-hover:bg-slate-50 dark:group-hover:bg-[#1E2E38] border-b border-r border-slate-100 dark:border-slate-800 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.06)]">
                        {r.categoryName}
                      </td>
                      {r.months.map((m, i) => (
                        <td
                          key={i}
                          className="px-3 py-2 text-right font-mono-tabular text-slate-500 dark:text-slate-400 whitespace-nowrap border-b border-slate-100 dark:border-slate-800"
                        >
                          {m > 0 ? formatBRL(m) : '—'}
                        </td>
                      ))}
                      <td className="px-4 py-2 text-right font-mono-tabular font-medium whitespace-nowrap border-b border-l border-slate-100 dark:border-slate-800">
                        {formatBRL(r.totalCents)}
                      </td>
                    </tr>
                  ))}

                  <tr className="font-bold text-[#142B35] dark:text-white">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-slate-100 dark:bg-slate-800 border-t border-r border-slate-200 dark:border-slate-700 shadow-[2px_0_6px_-2px_rgba(15,23,42,0.08)] whitespace-nowrap">
                      (=) RESULTADO LÍQUIDO
                    </td>
                    {dre.monthlyNet.map((val, i) => (
                      <td
                        key={i}
                        className={`px-3 py-3 text-right font-mono-tabular whitespace-nowrap bg-slate-100 dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 ${
                          val >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {formatBRL(val)}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right font-mono-tabular whitespace-nowrap bg-slate-100 dark:bg-slate-800 border-t border-l border-slate-200 dark:border-slate-700">
                      {formatBRL(dre.netResultCents)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === 'calendar' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => shiftMonth(-1)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-display font-semibold text-base text-[#142B35] dark:text-white min-w-28 text-center">
                  {MONTHS_SHORT[cm - 1]} / {cy}
                </span>
                <button type="button" onClick={() => shiftMonth(1)} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <select value={calFilter} onChange={(e) => setCalFilter(e.target.value)} className={`${inputCls} w-44 py-1.5 text-xs`}>
                <option value="all">Todos os eventos</option>
                <option value="payable">Contas a pagar</option>
                <option value="receivable">Contas a receber</option>
                <option value="invoice">Faturas de cartão</option>
                <option value="income">Receitas</option>
                <option value="expense">Despesas</option>
                <option value="goal">Metas</option>
              </select>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-400">
              {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calCells.map((day, idx) => {
                if (!day) return <div key={`empty_${idx}`} className="h-20 rounded-lg bg-slate-50/40 dark:bg-slate-900/30" />;
                const dateStr = `${calMonth}-${String(day).padStart(2, '0')}`;
                const dayEvents = filteredCalEvents.filter((e) => e.date === dateStr);
                const isSelected = selectedDay === dateStr;
                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedDay(dateStr)}
                    className={`h-20 p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#D6B45B] bg-[#D6B45B]/10'
                        : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <span className="text-xs font-mono-tabular font-semibold text-[#142B35] dark:text-white">
                      {day}
                    </span>
                    <div className="space-y-0.5 overflow-hidden">
                      {dayEvents.slice(0, 2).map((ev) => (
                        <div
                          key={ev.id}
                          className={`text-[10px] truncate px-1 rounded ${
                            ev.kind === 'income' || ev.kind === 'receivable'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : ev.kind === 'goal' || ev.kind === 'invoice'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          }`}
                        >
                          {ev.title}
                        </div>
                      ))}
                      {dayEvents.length > 2 && (
                        <span className="text-[10px] text-slate-400">+{dayEvents.length - 2} mais</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
                {selectedDay ? `Eventos de ${formatDateBR(selectedDay)}` : 'Eventos do mês'}
              </h3>
              <Button size="sm" variant="secondary" onClick={() => onQuickAction('expense')}>
                <Plus className="w-3.5 h-3.5" />
                Lançar
              </Button>
            </div>
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {(selectedDay ? filteredCalEvents.filter((e) => e.date === selectedDay) : filteredCalEvents).map((ev) => (
                <div key={ev.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#142B35] dark:text-white truncate">{ev.title}</p>
                    <p className="text-slate-400">{formatDateBR(ev.date)}</p>
                  </div>
                  <span className="font-mono-tabular font-semibold shrink-0">{formatBRL(ev.amountCents)}</span>
                </div>
              ))}
              {(selectedDay ? filteredCalEvents.filter((e) => e.date === selectedDay) : filteredCalEvents).length === 0 && (
                <p className="text-xs text-slate-400 py-8 text-center">Nenhum evento financeiro encontrado.</p>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
