import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowLeftRight,
  ArrowUpCircle,
  BarChart3,
  Bell,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileSpreadsheet,
  FolderTree,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PieChart,
  Plus,
  Receipt,
  Search,
  Settings,
  Shield,
  Sun,
  Target,
  TrendingUp,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext.tsx';
import { apiFetch } from './lib/api.ts';
import { AuthPage } from './components/auth/AuthPage.tsx';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard.tsx';
import { QuickTransactionModal, type QuickActionKind } from './components/modals/QuickTransactionModal.tsx';
import { DashboardView } from './components/views/DashboardView.tsx';
import { TransactionsView } from './components/views/TransactionsView.tsx';
import { AccountsView } from './components/views/AccountsView.tsx';
import { CreditCardsView } from './components/views/CreditCardsView.tsx';
import { PayablesReceivablesView } from './components/views/PayablesReceivablesView.tsx';
import { OverdueBillsView } from './components/views/OverdueBillsView.tsx';
import { CashFlowView } from './components/views/CashFlowView.tsx';
import { PlanningView } from './components/views/PlanningView.tsx';
import { RegistriesView } from './components/views/RegistriesView.tsx';
import { ReportsAndCalendarView } from './components/views/ReportsAndCalendarView.tsx';
import { NotificationsAndSettingsView } from './components/views/NotificationsAndSettingsView.tsx';
import { ManualView } from './components/views/ManualView.tsx';
import { KendyLogo, ToastContainer } from './components/ui/Primitives.tsx';

type NavKey =
  | 'dashboard'
  | 'transactions'
  | 'settled'
  | 'transfers'
  | 'cash_flow'
  | 'payables'
  | 'receivables'
  | 'overdue_bills'
  | 'accounts'
  | 'statements'
  | 'cards'
  | 'invoices'
  | 'installments'
  | 'budgets'
  | 'goals'
  | 'cost_centers'
  | 'patrimony'
  | 'categories'
  | 'contacts'
  | 'payment_methods'
  | 'dre'
  | 'reports'
  | 'calendar'
  | 'notifications'
  | 'profile'
  | 'preferences'
  | 'security'
  | 'admin'
  | 'backup'
  | 'manual';

function KendyWebShell() {
  const { user, loading, theme, toggleTheme, logout, toasts, dismissToast, realtimeTick } = useAuth();

  // Handle /manual and /reset-password URL routes cleanly without breaking SPA state
  const [publicManual, setPublicManual] = useState(() => window.location.pathname === '/manual');
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get('token'));

  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  // Quick Action FAB & Modal
  const [fabOpen, setFabOpen] = useState(false);
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txKind, setTxKind] = useState<QuickActionKind>('expense');
  const [editingTx, setEditingTx] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!user) return;
    void apiFetch<Array<{ isRead: boolean }>>('/api/notifications')
      .then((list) => setUnreadCount(list.filter((n) => !n.isRead).length))
      .catch(() => {});
  }, [user, realtimeTick]);

  const openQuickAction = (kind: QuickActionKind) => {
    setEditingTx(null);
    setTxKind(kind);
    setTxModalOpen(true);
    setFabOpen(false);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F3F5F7] dark:bg-[#0F171C] flex items-center justify-center">
        <div className="space-y-3 text-center">
          <KendyLogo size="lg" />
          <p className="text-xs text-slate-500">Carregando seu ambiente financeiro...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    if (publicManual) {
      return (
        <>
          <ManualView
            isPublic
            onBack={() => {
              window.history.pushState({}, '', '/');
              setPublicManual(false);
            }}
          />
          <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        </>
      );
    }
    return (
      <>
        <AuthPage
          initialResetToken={resetToken}
          onOpenManual={() => {
            window.history.pushState({}, '', '/manual');
            setPublicManual(true);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  if (!user.profile?.onboardingCompleted) {
    return (
      <>
        <OnboardingWizard onFinished={() => setActiveNav('dashboard')} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const navGroups: Array<{
    title: string;
    items: Array<{ id: NavKey; label: string; icon: React.ComponentType<{ className?: string }> }>;
  }> = [
    {
      title: 'Painel Principal',
      items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }],
    },
    {
      title: 'Movimentação',
      items: [
        { id: 'transactions', label: 'Lançamentos', icon: Receipt },
        { id: 'cash_flow', label: 'Fluxo de Caixa', icon: TrendingUp },
        { id: 'payables', label: 'Contas a Pagar', icon: ArrowDownCircle },
        { id: 'receivables', label: 'Contas a Receber', icon: ArrowUpCircle },
        { id: 'overdue_bills', label: 'Contas Vencidas', icon: AlertTriangle },
        { id: 'settled', label: 'Pagas e Recebidas', icon: Wallet },
        { id: 'transfers', label: 'Transferências', icon: ArrowLeftRight },
      ],
    },
    {
      title: 'Contas',
      items: [
        { id: 'accounts', label: 'Minhas Contas', icon: Landmark },
        { id: 'statements', label: 'Extratos Bancários', icon: FileSpreadsheet },
      ],
    },
    {
      title: 'Cartões',
      items: [
        { id: 'cards', label: 'Cartões de Crédito', icon: CreditCard },
        { id: 'invoices', label: 'Faturas', icon: Receipt },
        { id: 'installments', label: 'Parcelamentos', icon: Calendar },
      ],
    },
    {
      title: 'Planejamento',
      items: [
        { id: 'budgets', label: 'Orçamento', icon: PieChart },
        { id: 'goals', label: 'Metas Financeiras', icon: Target },
        { id: 'cost_centers', label: 'Centros de Custos', icon: FolderTree },
        { id: 'patrimony', label: 'Patrimônio', icon: TrendingUp },
      ],
    },
    {
      title: 'Cadastros',
      items: [
        { id: 'categories', label: 'Categorias', icon: FolderTree },
        { id: 'contacts', label: 'Contatos', icon: Users },
        { id: 'payment_methods', label: 'Formas de Pagamento', icon: Wallet },
      ],
    },
    {
      title: 'Relatórios',
      items: [
        { id: 'dre', label: 'DRE Pessoal', icon: BarChart3 },
        { id: 'reports', label: 'Relatórios', icon: FileSpreadsheet },
        { id: 'calendar', label: 'Calendário Financeiro', icon: Calendar },
      ],
    },
    {
      title: 'Configurações',
      items: [
        { id: 'profile', label: 'Meu Perfil', icon: User },
        { id: 'security', label: 'Segurança & 2FA', icon: Shield },
        { id: 'preferences', label: 'Preferências', icon: Settings },
        ...(user.role === 'admin' ? [{ id: 'admin' as NavKey, label: 'Administração', icon: Shield }] : []),
        { id: 'backup', label: 'Backup & Versões', icon: Settings },
        { id: 'manual', label: 'Manual do Usuário', icon: BookOpen },
      ],
    },
  ];

  const renderContent = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardView onQuickAction={openQuickAction} onNavigate={(t) => setActiveNav(t as NavKey)} />;
      case 'transactions':
        return (
          <TransactionsView
            initialTab="all"
            globalSearch={globalSearch}
            onNewAction={openQuickAction}
            onEditTx={(tx) => {
              setEditingTx(tx);
              setTxModalOpen(true);
            }}
          />
        );
      case 'settled':
        return (
          <TransactionsView
            initialTab="settled"
            globalSearch={globalSearch}
            onNewAction={openQuickAction}
            onEditTx={(tx) => {
              setEditingTx(tx);
              setTxModalOpen(true);
            }}
          />
        );
      case 'transfers':
        return (
          <TransactionsView
            initialTab="transfers"
            globalSearch={globalSearch}
            onNewAction={openQuickAction}
            onEditTx={(tx) => {
              setEditingTx(tx);
              setTxModalOpen(true);
            }}
          />
        );
      case 'cash_flow':
        return <CashFlowView />;
      case 'payables':
        return <PayablesReceivablesView mode="payables" />;
      case 'receivables':
        return <PayablesReceivablesView mode="receivables" />;
      case 'overdue_bills':
        return (
          <OverdueBillsView
            onNavigate={(t) => setActiveNav(t as NavKey)}
            onEditTx={(tx) => {
              setEditingTx(tx);
              setTxModalOpen(true);
            }}
          />
        );
      case 'accounts':
        return <AccountsView initialTab="accounts" />;
      case 'statements':
        return <AccountsView initialTab="statements" />;
      case 'cards':
        return <CreditCardsView initialTab="cards" />;
      case 'invoices':
        return <CreditCardsView initialTab="invoices" />;
      case 'installments':
        return <CreditCardsView initialTab="installments" />;
      case 'budgets':
        return <PlanningView initialTab="budgets" />;
      case 'goals':
        return <PlanningView initialTab="goals" />;
      case 'cost_centers':
        return <PlanningView initialTab="cost_centers" />;
      case 'patrimony':
        return <PlanningView initialTab="patrimony" />;
      case 'categories':
        return <RegistriesView initialTab="categories" />;
      case 'contacts':
        return <RegistriesView initialTab="contacts" />;
      case 'payment_methods':
        return <RegistriesView initialTab="payment_methods" />;
      case 'dre':
        return <ReportsAndCalendarView initialTab="dre" onQuickAction={openQuickAction} />;
      case 'reports':
        return <ReportsAndCalendarView initialTab="reports" onQuickAction={openQuickAction} />;
      case 'calendar':
        return <ReportsAndCalendarView initialTab="calendar" onQuickAction={openQuickAction} />;
      case 'notifications':
        return <NotificationsAndSettingsView initialSection="notifications" />;
      case 'profile':
        return <NotificationsAndSettingsView initialSection="profile" />;
      case 'security':
        return <NotificationsAndSettingsView initialSection="security" />;
      case 'preferences':
        return <NotificationsAndSettingsView initialSection="preferences" />;
      case 'admin':
        return <NotificationsAndSettingsView initialSection="admin" />;
      case 'backup':
        return <NotificationsAndSettingsView initialSection="backup" />;
      case 'manual':
        return <ManualView />;
      default:
        return <DashboardView onQuickAction={openQuickAction} onNavigate={(t) => setActiveNav(t as NavKey)} />;
    }
  };

  return (
    <div className="min-h-screen flex bg-[#F3F5F7] dark:bg-[#0F171C] text-[#303A40] dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Fixed Collapsible Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen bg-[#142B35] text-white flex flex-col border-r border-white/10 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-64'
        } ${mobileMenuOpen ? 'w-64 translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/10 shrink-0">
          {!sidebarCollapsed ? (
            <KendyLogo light size="md" />
          ) : (
            <span className="font-display font-bold text-[#D6B45B] mx-auto">KW</span>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
            title="Recolher menu"
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              {!sidebarCollapsed && (
                <p className="px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.title}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#D6B45B] text-[#142B35] font-semibold'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-white/10 shrink-0">
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:bg-white/10 cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Encerrar sessão</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white dark:bg-[#19262E] border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={globalSearch}
                onChange={(e) => {
                  setGlobalSearch(e.target.value);
                  if (e.target.value.trim() && activeNav !== 'transactions') {
                    setActiveNav('transactions');
                  }
                }}
                placeholder="Pesquisar lançamentos, categorias..."
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-[#F3F5F7] dark:bg-[#121C22] focus:outline-none focus:ring-2 focus:ring-[#D6B45B]/40"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveNav('notifications')}
              className="relative p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Central de notificações"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'}
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveNav('profile')}
              className="flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <div className="w-7 h-7 rounded-full bg-[#142B35] text-[#D6B45B] flex items-center justify-center text-xs font-bold">
                {(user.profile?.fullName || user.email).slice(0, 1).toUpperCase()}
              </div>
              <span className="hidden sm:inline text-xs font-medium text-[#142B35] dark:text-white max-w-32 truncate">
                {user.profile?.fullName || user.email}
              </span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto pb-24">
          {renderContent()}
        </main>
      </div>

      {/* Floating Quick Action Button (FAB) */}
      <div className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-2 no-print">
        {fabOpen && (
          <div className="bg-white dark:bg-[#19262E] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-2 w-52 space-y-1">
            {[
              { kind: 'income' as QuickActionKind, label: 'Nova receita', color: 'text-emerald-600' },
              { kind: 'expense' as QuickActionKind, label: 'Nova despesa', color: 'text-rose-600' },
              { kind: 'transfer' as QuickActionKind, label: 'Nova transferência', color: 'text-blue-600' },
              { kind: 'card_purchase' as QuickActionKind, label: 'Nova compra no cartão', color: 'text-[#D6B45B]' },
            ].map((act) => (
              <button
                key={act.kind}
                type="button"
                onClick={() => openQuickAction(act.kind)}
                className="w-full text-left px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between cursor-pointer"
              >
                <span className="text-[#142B35] dark:text-white">{act.label}</span>
                <span className={`font-bold ${act.color}`}>+</span>
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setFabOpen((o) => !o)}
          aria-label="Ações financeiras rápidas"
          className="w-13 h-13 rounded-full bg-[#142B35] dark:bg-[#D6B45B] text-[#D6B45B] dark:text-[#142B35] shadow-lg hover:scale-105 transition-transform flex items-center justify-center cursor-pointer"
        >
          <Plus className={`w-6 h-6 transition-transform ${fabOpen ? 'rotate-45' : ''}`} />
        </button>
      </div>

      <QuickTransactionModal
        open={txModalOpen}
        initialKind={txKind}
        editingTx={editingTx}
        onClose={() => {
          setTxModalOpen(false);
          setEditingTx(null);
        }}
        onSaved={() => {
          // Real-time SSE automatically refreshes views, and modal closes cleanly
        }}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <KendyWebShell />
    </AuthProvider>
  );
}
