import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { CategoryThreeMonthStat } from './financeRules.ts';

export type BudgetGoalMode = 'balanced' | 'economy' | 'conservative';

export class GeminiSuggestionError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface GeminiCategorySuggestion {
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

export interface GeminiBudgetAnalysisResult {
  overallSummary: string;
  suggestions: GeminiCategorySuggestion[];
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiSuggestionError(
      'Chave da API do Gemini não configurada no servidor. Verifique a variável GEMINI_API_KEY nas configurações.',
      503
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatCentsReais(cents: number): string {
  return (cents / 100).toFixed(2);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapGeminiError(err: unknown): GeminiSuggestionError {
  if (err instanceof GeminiSuggestionError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes('permission_denied') || lower.includes('api_key_invalid') || lower.includes('403')) {
    return new GeminiSuggestionError(
      'A chave configurada da API do Gemini é inválida ou não possui permissão. Verifique Settings > Secrets.',
      502
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new GeminiSuggestionError(
      'Limite de requisições da API do Gemini atingido no momento. Tente novamente em alguns instantes.',
      429
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new GeminiSuggestionError(
      'O modelo Gemini solicitado não está disponível no momento.',
      502
    );
  }
  return new GeminiSuggestionError(
    'Não foi possível concluir a análise de orçamento com o Gemini no momento. Tente novamente.',
    502
  );
}

export async function generateGeminiBudgetSuggestions(params: {
  targetMonth: string;
  analyzedMonths: string[];
  goalMode: BudgetGoalMode;
  avgMonthlyIncomeCents: number;
  avgMonthlySpentCents: number;
  uncategorized3MonthsCents: number;
  categoryStats: CategoryThreeMonthStat[];
}): Promise<GeminiBudgetAnalysisResult> {
  const ai = getGeminiClient();

  const relevantCategories = params.categoryStats.filter(
    (c) => c.total3MonthsCents > 0 || c.currentLimitCents !== null
  );
  const categoriesForModel =
    relevantCategories.length > 0 ? relevantCategories : params.categoryStats.slice(0, 15);

  if (categoriesForModel.length === 0) {
    throw new GeminiSuggestionError(
      'Nenhuma categoria de despesa encontrada para gerar sugestões de orçamento.',
      400
    );
  }

  const modeInstruction =
    params.goalMode === 'economy'
      ? 'Modo ECONOMIA: priorize redução de 10% a 15% nas categorias variáveis ou discricionárias (como lazer, restaurantes, compras), mantendo itens essenciais realistas.'
      : params.goalMode === 'conservative'
      ? 'Modo CONSERVADOR: adicione uma margem de segurança de 5% a 10% acima da média recente para absorver variações sazonais e evitar estouros.'
      : 'Modo EQUILIBRADO: alinhe os limites à média real dos últimos 3 meses, ajustando tendências de alta/queda para manter o orçamento sustentável frente à renda.';

  const payloadForPrompt = {
    mesAlvo: params.targetMonth,
    mesesAnalisados: params.analyzedMonths,
    perfilObjetivo: params.goalMode,
    rendaMediaMensalBRL: formatCentsReais(params.avgMonthlyIncomeCents),
    gastoMedioMensalTotalBRL: formatCentsReais(params.avgMonthlySpentCents),
    gastosSemCategoria3MesesBRL: formatCentsReais(params.uncategorized3MonthsCents),
    categorias: categoriesForModel.map((c) => ({
      categoryId: c.categoryId,
      nome: c.categoryName,
      gastosMensaisBRL: c.monthlyCents.map((m) => ({
        mes: m.month,
        valorBRL: formatCentsReais(m.spentCents),
      })),
      total3MesesBRL: formatCentsReais(c.total3MonthsCents),
      media3MesesBRL: formatCentsReais(c.average3MonthsCents),
      mediaMesesAtivosBRL: formatCentsReais(c.averageActiveMonthsCents),
      tendenciaHistorica: c.trend,
      limiteAtualDefinidoBRL: c.currentLimitCents !== null ? formatCentsReais(c.currentLimitCents) : null,
    })),
  };

  const systemInstruction = [
    'Você é um planejador financeiro pessoal sênior do sistema KendyWeb.',
    'Analise o histórico real dos últimos 3 meses do usuário e sugira limites mensais de orçamento práticos em Reais (BRL) para cada categoria fornecida.',
    modeInstruction,
    'Regras obrigatórias:',
    '1. Retorne uma sugestão para cada categoryId presente na entrada, preservando exatamente o categoryId inteiro.',
    '2. Os valores suggestedLimitReais devem ser números positivos realistas (arredondados para múltiplos práticos de R$ 10 ou inteiros quando apropriado, sempre > 0).',
    '3. Se uma categoria tiver histórico zero mas possuir limite atual definido, considere esse limite e recomende manutenção ou ajuste moderado.',
    '4. Escreva overallSummary (2 a 3 frases objetivas em português do Brasil) e rationale por categoria (1 a 2 frases curtas citando os valores ou tendência observada).',
    '5. Nunca invente categorias que não estejam na lista de entrada.',
  ].join('\n');

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Dados financeiros reais dos últimos 3 meses do usuário:\n${JSON.stringify(payloadForPrompt)}`,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallSummary: {
                type: Type.STRING,
                description: 'Resumo executivo em português sobre o padrão de gastos nos últimos 3 meses e estratégia recomendada.',
              },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    categoryId: {
                      type: Type.INTEGER,
                      description: 'ID exato da categoria de despesa.',
                    },
                    suggestedLimitReais: {
                      type: Type.NUMBER,
                      description: 'Valor sugerido do limite mensal em BRL (ex: 1250.00).',
                    },
                    rationale: {
                      type: Type.STRING,
                      description: 'Justificativa curta em português baseada nos 3 meses.',
                    },
                    trend: {
                      type: Type.STRING,
                      description: 'Tendência: alta, estavel, queda ou sem_historico.',
                    },
                    priority: {
                      type: Type.STRING,
                      description: 'Classificação: essencial, otimizar ou controlar.',
                    },
                  },
                },
              },
            },
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new GeminiSuggestionError('O Gemini retornou uma resposta vazia. Tente novamente.', 502);
      }

      const parsed = JSON.parse(rawText) as {
        overallSummary?: string;
        suggestions?: Array<{
          categoryId?: number;
          suggestedLimitReais?: number;
          rationale?: string;
          trend?: string;
          priority?: string;
        }>;
      };

      const statById = new Map(categoriesForModel.map((c) => [c.categoryId, c]));
      const seenIds = new Set<number>();
      const suggestions: GeminiCategorySuggestion[] = [];

      for (const item of parsed.suggestions || []) {
        const catId = Number(item.categoryId);
        const stat = statById.get(catId);
        if (!stat || seenIds.has(catId)) continue;
        seenIds.add(catId);

        const rawLimit = Number(item.suggestedLimitReais);
        const suggestedLimitCents =
          Number.isFinite(rawLimit) && rawLimit > 0
            ? Math.max(100, Math.round(rawLimit * 100))
            : Math.max(100, stat.averageActiveMonthsCents || stat.currentLimitCents || 10000);

        const trendNorm: GeminiCategorySuggestion['trend'] =
          item.trend === 'alta' || item.trend === 'queda' || item.trend === 'sem_historico'
            ? item.trend
            : 'estavel';
        const priorityNorm: GeminiCategorySuggestion['priority'] =
          item.priority === 'essencial' || item.priority === 'controlar'
            ? item.priority
            : 'otimizar';

        suggestions.push({
          categoryId: catId,
          categoryName: stat.categoryName,
          suggestedLimitCents,
          rationale: String(item.rationale || '').trim() || 'Sugestão calculada com base no histórico dos últimos 3 meses.',
          trend: trendNorm,
          priority: priorityNorm,
          monthlyCents: stat.monthlyCents,
          total3MonthsCents: stat.total3MonthsCents,
          average3MonthsCents: stat.average3MonthsCents,
          averageActiveMonthsCents: stat.averageActiveMonthsCents,
          existingBudgetId: stat.existingBudgetId,
          currentLimitCents: stat.currentLimitCents,
        });
      }

      // Sort by highest suggested limit first
      suggestions.sort((a, b) => b.suggestedLimitCents - a.suggestedLimitCents);

      if (suggestions.length === 0) {
        throw new GeminiSuggestionError(
          'Não foi possível estruturar sugestões válidas para suas categorias. Tente novamente.',
          502
        );
      }

      return {
        overallSummary:
          String(parsed.overallSummary || '').trim() ||
          'Análise concluída com base no seu histórico de gastos dos últimos 3 meses.',
        suggestions,
      };
    } catch (err) {
      lastError = err;
      const mapped = mapGeminiError(err);
      const isRetryable = mapped.statusCode === 429 || mapped.statusCode === 502;
      if (attempt < 2 && isRetryable && !(err instanceof GeminiSuggestionError)) {
        await sleep(600 * (attempt + 1));
        continue;
      }
      throw mapped;
    }
  }

  throw mapGeminiError(lastError);
}
