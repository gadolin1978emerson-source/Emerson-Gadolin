import React, { useState } from 'react';
import { ArrowLeft, BookOpen, Printer, Search } from 'lucide-react';
import { Button, Card, KendyLogo, inputCls } from '../ui/Primitives.tsx';

const SECTIONS = [
  {
    id: 'primeiros-passos',
    title: '1. Primeiros Passos',
    content:
      'O KendyWeb é um gerenciador financeiro pessoal completo. Após criar sua conta, o assistente de configuração inicial orienta você a cadastrar suas contas bancárias, cartões de crédito, limites de orçamento e metas financeiras.',
  },
  {
    id: 'autenticacao-2fa',
    title: '2. Login, Cadastro e Autenticação 2FA',
    content:
      'O acesso ao sistema exige autenticação individual por e-mail e senha ou Google Sign-In. Em Configurações > Segurança & 2FA você pode ativar a verificação em duas etapas por Aplicativo Autenticador (Google Authenticator / Authy via QR Code) ou por SMS, além de gerar códigos de recuperação.',
  },
  {
    id: 'dashboard',
    title: '3. Dashboard Financeiro',
    content:
      'O painel principal exibe Saldo Atual (valores liquidados), Saldo Projetado (incluindo contas a pagar e a receber), Receitas, Despesas, gráficos interativos de fluxo de caixa e próximos vencimentos com liquidação rápida em um clique.',
  },
  {
    id: 'lancamentos',
    title: '4. Lançamentos e Anexos',
    content:
      'Use o botão flutuante "+" no canto inferior direito para lançar receitas, despesas, transferências ou compras no cartão. Você pode configurar recorrências (semanal, mensal, anual), parcelamentos e anexar até 10 documentos por lançamento (PDF, imagens, XML, Excel, OFX, até 10 MB por arquivo).',
  },
  {
    id: 'contas',
    title: '5. Contas Bancárias e Extratos',
    content:
      'Cadastre contas em bancos tradicionais, digitais, cooperativas, fintechs e corretoras brasileiras. Cada conta possui extrato individual com saldo acumulado, filtros por período/categoria e exportação em CSV ou impressão.',
  },
  {
    id: 'cartoes',
    title: '6. Cartões de Crédito, Faturas e Parcelamentos',
    content:
      'Ao registrar uma compra parcelada no cartão, o KendyWeb distribui automaticamente cada parcela nas faturas futuras conforme o dia de fechamento. Utilize o botão "Fechar Cartão?" para encerrar a fatura manualmente ou antecipadamente. Ao pagar a fatura, apenas uma única saída é contabilizada na conta bancária, evitando duplicidade.',
  },
  {
    id: 'pagar',
    title: '7. Contas a Pagar',
    content:
      'Gerencie obrigações futuras com fornecedores, acompanhe itens pendentes, agendados ou vencidos e registre pagamentos totais ou parciais vinculados à sua conta bancária.',
  },
  {
    id: 'receber',
    title: '8. Contas a Receber',
    content:
      'Controle valores previstos de clientes com datas de previsão, filtros de status e registro de recebimentos parciais ou integrais.',
  },
  {
    id: 'orcamento',
    title: '9. Orçamento e Alertas',
    content:
      'Defina tetos mensais por categoria, subcategoria ou centro de custo. O sistema emite alertas automáticos ao atingir 50%, 70%, 80% e 100% do limite definido.',
  },
  {
    id: 'metas',
    title: '10. Metas Financeiras e Patrimônio',
    content:
      'Crie objetivos com valor desejado e prazo, registre aportes periódicos e acompanhe sua evolução patrimonial consolidando ativos, investimentos e passivos.',
  },
  {
    id: 'relatorios',
    title: '11. Relatórios, DRE Pessoal e Calendário',
    content:
      'Visualize o Demonstrativo de Resultados Financeiros Pessoais (DRE) mensal e anual com layout preparado para impressão, além do calendário mensal interativo com todos os vencimentos.',
  },
  {
    id: 'seguranca',
    title: '12. Segurança, Isolamento e Backup',
    content:
      'Cada usuário opera em ambiente isolado no PostgreSQL com proteção de APIs no servidor, controle de sessões ativas, auditoria, exportação e restauração de backup em JSON.',
  },
];

const FAQS = [
  {
    q: 'Transferências entre contas entram como receita ou despesa?',
    a: 'Não. Transferências debitam a conta de origem e creditam a conta de destino sem distorcer receitas, despesas ou a DRE Pessoal.',
  },
  {
    q: 'O pagamento da fatura do cartão duplica minhas despesas?',
    a: 'Não. As compras no cartão compõem a fatura e consomem o limite; na conta bancária é lançada uma única saída referente ao pagamento da fatura.',
  },
  {
    q: 'Como remover dados de demonstração?',
    a: 'Caso tenha optado por carregar dados [DEMO] no primeiro acesso, basta clicar em "Remover dados de demonstração" no topo do Dashboard.',
  },
];

export function ManualView({ onBack, isPublic = false }: { onBack?: () => void; isPublic?: boolean }) {
  const [query, setQuery] = useState('');

  const filteredSections = SECTIONS.filter(
    (s) =>
      s.title.toLowerCase().includes(query.toLowerCase()) ||
      s.content.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className={isPublic ? 'min-h-screen bg-[#F3F5F7] dark:bg-[#0F171C] p-6 sm:p-10' : 'space-y-6'}>
      <div className={isPublic ? 'max-w-5xl mx-auto space-y-6' : 'space-y-6'}>
        <div className="flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-4">
            {isPublic && <KendyLogo />}
            {onBack && (
              <Button variant="secondary" size="sm" onClick={onBack}>
                <ArrowLeft className="w-4 h-4" />
                Voltar
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar no manual..."
                className={`${inputCls} pl-8 py-1.5 text-xs w-56`}
              />
            </div>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="w-4 h-4" />
              Imprimir / Salvar PDF
            </Button>
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl font-display font-bold text-[#142B35] dark:text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-[#D6B45B]" />
            Manual do Usuário — KendyWeb
          </h1>
          <p className="text-xs text-slate-500">
            Guia oficial de utilização, regras financeiras e segurança da plataforma
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <Card className="p-4 h-fit space-y-2 no-print">
            <p className="text-xs font-semibold text-[#142B35] dark:text-white uppercase tracking-wider">Índice</p>
            <nav className="space-y-1">
              {SECTIONS.map((s) => (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  className="block text-xs text-slate-600 dark:text-slate-300 hover:text-[#142B35] dark:hover:text-[#D6B45B] py-1"
                >
                  {s.title}
                </a>
              ))}
            </nav>
          </Card>

          <div className="lg:col-span-3 space-y-4">
            {filteredSections.map((s) => (
              <Card key={s.id} className="p-6 space-y-2">
                <h2 id={s.id} className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                  {s.title}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{s.content}</p>
              </Card>
            ))}

            <Card className="p-6 space-y-4">
              <h2 className="text-base font-display font-semibold text-[#142B35] dark:text-white">
                Perguntas Frequentes (FAQ)
              </h2>
              <div className="space-y-3">
                {FAQS.map((f, idx) => (
                  <div key={idx} className="border-b border-slate-100 dark:border-slate-800 pb-3 last:border-none last:pb-0">
                    <p className="text-sm font-medium text-[#142B35] dark:text-white">{f.q}</p>
                    <p className="text-xs text-slate-500 mt-1">{f.a}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
