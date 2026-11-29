import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bankInstitutions,
  categories,
  costCenters,
  financialSettings,
  paymentMethods,
  subcategories,
  systemVersions,
} from '../db/schema.ts';

const BRAZILIAN_BANKS = [
  { code: '001', name: 'Banco do Brasil', shortName: 'BB', category: 'tradicional', brandColor: '#FACC15', iconKey: 'bb' },
  { code: '341', name: 'Itaú Unibanco', shortName: 'Itaú', category: 'tradicional', brandColor: '#EC7000', iconKey: 'itau' },
  { code: '237', name: 'Bradesco', shortName: 'Bradesco', category: 'tradicional', brandColor: '#CC092F', iconKey: 'bradesco' },
  { code: '033', name: 'Santander Brasil', shortName: 'Santander', category: 'tradicional', brandColor: '#EC0000', iconKey: 'santander' },
  { code: '104', name: 'Caixa Econômica Federal', shortName: 'Caixa', category: 'tradicional', brandColor: '#005CA9', iconKey: 'caixa' },
  { code: '260', name: 'Nubank (Nu Pagamentos)', shortName: 'Nubank', category: 'digital', brandColor: '#820AD1', iconKey: 'nubank' },
  { code: '077', name: 'Banco Inter', shortName: 'Inter', category: 'digital', brandColor: '#FF7A00', iconKey: 'inter' },
  { code: '336', name: 'C6 Bank', shortName: 'C6 Bank', category: 'digital', brandColor: '#242424', iconKey: 'c6' },
  { code: '208', name: 'BTG Pactual', shortName: 'BTG', category: 'corretora', brandColor: '#002D5A', iconKey: 'btg' },
  { code: '102', name: 'XP Investimentos', shortName: 'XP', category: 'corretora', brandColor: '#111827', iconKey: 'xp' },
  { code: '748', name: 'Sicredi', shortName: 'Sicredi', category: 'cooperativa', brandColor: '#3FA110', iconKey: 'sicredi' },
  { code: '756', name: 'Sicoob', shortName: 'Sicoob', category: 'cooperativa', brandColor: '#003641', iconKey: 'sicoob' },
  { code: '323', name: 'Mercado Pago', shortName: 'Mercado Pago', category: 'fintech', brandColor: '#009EE3', iconKey: 'mercadopago' },
  { code: '380', name: 'PicPay', shortName: 'PicPay', category: 'fintech', brandColor: '#11C76F', iconKey: 'picpay' },
  { code: '290', name: 'PagBank (PagSeguro)', shortName: 'PagBank', category: 'fintech', brandColor: '#00A859', iconKey: 'pagbank' },
  { code: '735', name: 'Banco Neon', shortName: 'Neon', category: 'digital', brandColor: '#00D7D7', iconKey: 'neon' },
  { code: '212', name: 'Banco Original', shortName: 'Original', category: 'digital', brandColor: '#00A868', iconKey: 'original' },
  { code: '422', name: 'Banco Safra', shortName: 'Safra', category: 'tradicional', brandColor: '#1B2A4A', iconKey: 'safra' },
  { code: '197', name: 'Stone Pagamentos', shortName: 'Stone', category: 'fintech', brandColor: '#00A868', iconKey: 'stone' },
  { code: '389', name: 'Rico Investimentos', shortName: 'Rico', category: 'corretora', brandColor: '#FF5000', iconKey: 'rico' },
  { code: '000', name: 'Carteira / Dinheiro em Espécie', shortName: 'Carteira', category: 'carteira', brandColor: '#142B35', iconKey: 'wallet' },
];

let globalSeeded = false;

export async function ensureGlobalSeeds() {
  if (globalSeeded) return;
  try {
    for (const bank of BRAZILIAN_BANKS) {
      await db.insert(bankInstitutions).values(bank).onConflictDoNothing({ target: bankInstitutions.code });
    }
    await db
      .insert(systemVersions)
      .values({
        version: '1.0.0',
        title: 'Lançamento KendyWeb 1.0',
        releaseNotes:
          'Plataforma completa de gerenciamento financeiro pessoal com controle de contas, cartões de crédito, faturas, parcelamentos, contas a pagar/receber, fluxo de caixa, orçamento, metas, patrimônio, DRE pessoal e sincronização em tempo real.',
        isMandatory: false,
      })
      .onConflictDoNothing({ target: systemVersions.version });
    globalSeeded = true;
  } catch (error) {
    console.error('Error seeding global tables:', error);
  }
}

export async function initializeUserWorkspace(userId: number) {
  const existingCats = await db.select().from(categories).where(eq(categories.userId, userId));
  if (existingCats.length > 0) return;

  const defaultCategories: Array<{
    name: string;
    type: 'income' | 'expense';
    color: string;
    icon: string;
    subs: string[];
  }> = [
    { name: 'Salário', type: 'income', color: '#16A34A', icon: 'briefcase', subs: ['Salário Mensal', '13º Salário', 'Bônus / PLR'] },
    { name: 'Serviços & Freelance', type: 'income', color: '#0D9488', icon: 'laptop', subs: ['Consultoria', 'Projetos'] },
    { name: 'Rendimentos', type: 'income', color: '#D6B45B', icon: 'trending-up', subs: ['Dividendos', 'Renda Fixa', 'Juros'] },
    { name: 'Outras Receitas', type: 'income', color: '#2563EB', icon: 'plus-circle', subs: ['Reembolsos', 'Vendas'] },
    { name: 'Moradia', type: 'expense', color: '#142B35', icon: 'home', subs: ['Aluguel / Condomínio', 'Energia Elétrica', 'Água e Saneamento', 'Internet'] },
    { name: 'Alimentação', type: 'expense', color: '#EA580C', icon: 'utensils', subs: ['Supermercado', 'Restaurantes', 'Delivery'] },
    { name: 'Transporte', type: 'expense', color: '#0284C7', icon: 'car', subs: ['Combustível', 'Aplicativos', 'Manutenção', 'Estacionamento'] },
    { name: 'Saúde', type: 'expense', color: '#DC2626', icon: 'heart-pulse', subs: ['Plano de Saúde', 'Farmácia', 'Consultas'] },
    { name: 'Educação', type: 'expense', color: '#7C3AED', icon: 'graduation-cap', subs: ['Cursos', 'Livros', 'Mensalidades'] },
    { name: 'Lazer & Assinaturas', type: 'expense', color: '#DB2777', icon: 'sparkles', subs: ['Streaming', 'Viagens', 'Entretenimento'] },
    { name: 'Impostos & Taxas', type: 'expense', color: '#475569', icon: 'landmark', subs: ['IRPF', 'IPTU / IPVA', 'Tarifas Bancárias'] },
    { name: 'Outras Despesas', type: 'expense', color: '#64748B', icon: 'tag', subs: ['Diversos', 'Presentes'] },
  ];

  for (const cat of defaultCategories) {
    const [insertedCat] = await db
      .insert(categories)
      .values({
        userId,
        name: cat.name,
        type: cat.type,
        color: cat.color,
        icon: cat.icon,
        isDefault: true,
      })
      .returning();

    for (const subName of cat.subs) {
      await db.insert(subcategories).values({
        userId,
        categoryId: insertedCat.id,
        name: subName,
      });
    }
  }

  const defaultMethods = [
    { userId, name: 'Pix', type: 'pix', icon: 'zap', isDefault: true },
    { userId, name: 'Dinheiro', type: 'cash', icon: 'banknote', isDefault: true },
    { userId, name: 'Cartão de Débito', type: 'debit', icon: 'credit-card', isDefault: true },
    { userId, name: 'Cartão de Crédito', type: 'credit', icon: 'credit-card', isDefault: true },
    { userId, name: 'Transferência Bancária', type: 'transfer', icon: 'arrow-left-right', isDefault: true },
    { userId, name: 'Boleto Bancário', type: 'boleto', icon: 'barcode', isDefault: true },
    { userId, name: 'Outros', type: 'other', icon: 'wallet', isDefault: true },
  ];
  await db.insert(paymentMethods).values(defaultMethods);

  await db.insert(costCenters).values([
    { userId, name: 'Pessoal', description: 'Despesas e receitas pessoais', color: '#142B35', isActive: true },
    { userId, name: 'Família', description: 'Gastos compartilhados da casa', color: '#D6B45B', isActive: true },
    { userId, name: 'Profissional', description: 'Atividades profissionais e projetos', color: '#0284C7', isActive: true },
  ]);

  await db
    .insert(financialSettings)
    .values({
      userId,
      notifyDaysBefore: '[0,1,3,7]',
      browserNotifications: false,
      autoCloseInvoices: true,
      defaultCurrency: 'BRL',
      fiscalStartDay: 1,
    })
    .onConflictDoNothing({ target: financialSettings.userId });
}
