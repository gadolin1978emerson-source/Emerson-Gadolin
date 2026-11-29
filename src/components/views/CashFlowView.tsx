import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatBRL, formatDateBR } from '../../lib/api.ts';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { Card, inputCls, labelCls } from '../ui/Primitives.tsx';

interface CashFlowRow {
  date: string;
  realizedInCents: number;
  realizedOutCents: number;
  projectedInCents: number;
  projectedOutCents: number;
  totalInCents: number;
  totalOutCents: number;
  dailyResultCents: number;
  accumulatedBalanceCents: number;
}

export function CashFlowView() {
  const { realtimeTick } = useAuth();
  const [startDate, setStartDate] = useState(
    new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)
  );
  const [endDate, setEndDate] = useState(
    new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
  );
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [series, setSeries] = useState<CashFlowRow[]>([]);

  useEffect(() => {
    void apiFetch<{ series: CashFlowRow[] }>(
      `/api/cash-flow?startDate=${startDate}&endDate=${endDate}`
    ).then((res) => setSeries(res.series));
  }, [startDate, endDate, realtimeTick]);

  const groupedSeries = React.useMemo(() => {
    if (granularity === 'daily') {
      return series.map((r) => ({ ...r, label: formatDateBR(r.date) }));
    }
    const map = new Map<string, CashFlowRow & { label: string }>();
    for (const r of series) {
      const key =
        granularity === 'monthly'
          ? r.date.slice(0, 7)
          : (() => {
              const dt = new Date(`${r.date}T00:00:00Z`);
              const day = dt.getUTCDay();
              dt.setUTCDate(dt.getUTCDate() - day);
              return dt.toISOString().slice(0, 10);
            })();
      const prev = map.get(key) || {
        date: key,
        label: granularity === 'monthly' ? key : `Sem ${formatDateBR(key)}`,
        realizedInCents: 0,
        realizedOutCents: 0,
        projectedInCents: 0,
        projectedOutCents: 0,
        totalInCents: 0,
        totalOutCents: 0,
        dailyResultCents: 0,
        accumulatedBalanceCents: r.accumulatedBalanceCents,
      };
      prev.realizedInCents += r.realizedInCents;
      prev.realizedOutCents += r.realizedOutCents;
      prev.projectedInCents += r.projectedInCents;
      prev.projectedOutCents += r.projectedOutCents;
      prev.totalInCents += r.totalInCents;
      prev.totalOutCents += r.totalOutCents;
      prev.dailyResultCents += r.dailyResultCents;
      prev.accumulatedBalanceCents = r.accumulatedBalanceCents;
      map.set(key, prev);
    }
    return Array.from(map.values());
  }, [series, granularity]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white">
            Fluxo de Caixa
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Separação entre movimentações realizadas e projeções futuras com saldo acumulado
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className={labelCls}>De</label>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={`${inputCls} py-1.5 text-xs`} />
          </div>
          <div>
            <label className={labelCls}>Até</label>
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={`${inputCls} py-1.5 text-xs`} />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            {[
              { id: 'daily', label: 'Diário' },
              { id: 'weekly', label: 'Semanal' },
              { id: 'monthly', label: 'Mensal' },
            ].map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGranularity(g.id as typeof granularity)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                  granularity === g.id
                    ? 'bg-white dark:bg-[#19262E] text-[#142B35] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
            Entradas vs Saídas (Realizado + Projetado)
          </h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={groupedSeries.map((r) => ({
                  label: r.label,
                  Entradas: r.totalInCents / 100,
                  Saidas: r.totalOutCents / 100,
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatBRL(Math.round(Number(val) * 100))} />
                <Bar dataKey="Entradas" fill="#16A34A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Saidas" fill="#DC2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-display font-semibold text-[#142B35] dark:text-white">
            Projeção de Saldo Acumulado
          </h3>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={groupedSeries.map((r) => ({
                  label: r.label,
                  Saldo: r.accumulatedBalanceCents / 100,
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.15} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatBRL(Math.round(Number(val) * 100))} />
                <Area type="monotone" dataKey="Saldo" stroke="#142B35" fill="#D6B45B" fillOpacity={0.28} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                <th className="px-5 py-3 font-medium">Período</th>
                <th className="px-5 py-3 font-medium text-right">Entradas Realizadas</th>
                <th className="px-5 py-3 font-medium text-right">Saídas Realizadas</th>
                <th className="px-5 py-3 font-medium text-right">Entradas Futuras</th>
                <th className="px-5 py-3 font-medium text-right">Saídas Futuras</th>
                <th className="px-5 py-3 font-medium text-right">Resultado</th>
                <th className="px-5 py-3 font-medium text-right">Saldo Acumulado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {groupedSeries.map((row) => (
                <tr key={row.date} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-5 py-3 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">{row.label}</td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-emerald-600 dark:text-emerald-400">
                    {formatBRL(row.realizedInCents)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-rose-600 dark:text-rose-400">
                    {formatBRL(row.realizedOutCents)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-emerald-500/80">
                    {formatBRL(row.projectedInCents)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular text-rose-500/80">
                    {formatBRL(row.projectedOutCents)}
                  </td>
                  <td
                    className={`px-5 py-3 text-right font-mono-tabular font-medium ${
                      row.dailyResultCents >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {formatBRL(row.dailyResultCents)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono-tabular font-semibold text-[#142B35] dark:text-white">
                    {formatBRL(row.accumulatedBalanceCents)}
                  </td>
                </tr>
              ))}
              {groupedSeries.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-xs text-slate-400">
                    Sem movimentações no intervalo selecionado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
