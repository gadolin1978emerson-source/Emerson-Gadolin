import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Users
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  passwordSalt: text('password_salt'),
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  emailVerified: boolean('email_verified').notNull().default(true),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. User Profiles
export const userProfiles = pgTable('user_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  fullName: text('full_name').notNull(),
  avatarUrl: text('avatar_url'),
  acceptedTermsAt: timestamp('accepted_terms_at'),
  onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
  onboardingStep: integer('onboarding_step').notNull().default(1),
  theme: text('theme').notNull().default('light'), // 'light' | 'dark'
  currency: text('currency').notNull().default('BRL'),
  deletionRequestedAt: timestamp('deletion_requested_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. User Sessions (Secure session tracking & revocation)
export const userSessions = pgTable(
  'user_sessions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    deviceInfo: text('device_info'),
    rememberMe: boolean('remember_me').notNull().default(false),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('user_sessions_user_idx').on(t.userId)]
);

// 4. Password Reset Tokens
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('password_reset_user_idx').on(t.userId)]
);

// 4b. Two-Factor Authentication (2FA: TOTP Authenticator App & SMS)
export const userTwoFactor = pgTable('user_two_factor', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  enabled: boolean('enabled').notNull().default(false),
  method: text('method').notNull().default('totp'), // 'totp' | 'sms'
  totpSecret: text('totp_secret'),
  phoneNumber: text('phone_number'),
  backupCodesJson: text('backup_codes_json'), // JSON array of SHA-256 hashed backup codes
  pendingSmsCodeHash: text('pending_sms_code_hash'),
  pendingSmsExpiresAt: timestamp('pending_sms_expires_at'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 4c. Two-Factor Login Challenges
export const twoFactorChallenges = pgTable(
  'two_factor_challenges',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    challengeTokenHash: text('challenge_token_hash').notNull().unique(),
    method: text('method').notNull(), // 'totp' | 'sms'
    rememberMe: boolean('remember_me').notNull().default(false),
    smsCodeHash: text('sms_code_hash'),
    expiresAt: timestamp('expires_at').notNull(),
    verifiedAt: timestamp('verified_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('two_factor_challenges_user_idx').on(t.userId)]
);

// 5. Bank Institutions (Brazilian catalog)
export const bankInstitutions = pgTable('bank_institutions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  category: text('category').notNull(), // 'tradicional' | 'digital' | 'cooperativa' | 'fintech' | 'corretora' | 'carteira'
  brandColor: text('brand_color').notNull(),
  iconKey: text('icon_key').notNull(),
});

// 6. Bank Accounts
export const accounts = pgTable(
  'accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    institutionId: integer('institution_id').references(() => bankInstitutions.id),
    name: text('name').notNull(),
    accountType: text('account_type').notNull(), // 'corrente' | 'poupanca' | 'digital' | 'investimento' | 'carteira'
    agency: text('agency'),
    accountNumber: text('account_number'),
    initialBalanceCents: bigint('initial_balance_cents', { mode: 'number' }).notNull().default(0),
    initialBalanceDate: text('initial_balance_date').notNull(), // YYYY-MM-DD
    color: text('color').notNull().default('#142B35'),
    icon: text('icon').notNull().default('landmark'),
    notes: text('notes'),
    isArchived: boolean('is_archived').notNull().default(false),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)]
);

// 7. Categories
export const categories = pgTable(
  'categories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(), // 'income' | 'expense'
    color: text('color').notNull().default('#142B35'),
    icon: text('icon').notNull().default('tag'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('categories_user_idx').on(t.userId)]
);

// 8. Subcategories
export const subcategories = pgTable(
  'subcategories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id')
      .references(() => categories.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('subcategories_user_idx').on(t.userId), index('subcategories_cat_idx').on(t.categoryId)]
);

// 9. Payment Methods
export const paymentMethods = pgTable(
  'payment_methods',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(), // 'cash' | 'pix' | 'debit' | 'credit' | 'transfer' | 'boleto' | 'other'
    icon: text('icon').notNull().default('wallet'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('payment_methods_user_idx').on(t.userId)]
);

// 10. Cost Centers
export const costCenters = pgTable(
  'cost_centers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description'),
    color: text('color').notNull().default('#D6B45B'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('cost_centers_user_idx').on(t.userId)]
);

// 11. Contacts (Clients & Suppliers)
export const contacts = pgTable(
  'contacts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    type: text('type').notNull().default('both'), // 'client' | 'supplier' | 'both'
    cpf: text('cpf'),
    cnpj: text('cnpj'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('contacts_user_idx').on(t.userId)]
);

// 12. Credit Cards
export const creditCards = pgTable(
  'credit_cards',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    issuerBank: text('issuer_bank').notNull(),
    brand: text('brand').notNull().default('mastercard'), // 'visa' | 'mastercard' | 'elo' | 'amex' | 'hipercard' | 'outro'
    limitTotalCents: bigint('limit_total_cents', { mode: 'number' }).notNull(),
    closingDay: integer('closing_day').notNull(),
    dueDay: integer('due_day').notNull(),
    paymentAccountId: integer('payment_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    color: text('color').notNull().default('#142B35'),
    icon: text('icon').notNull().default('credit-card'),
    isArchived: boolean('is_archived').notNull().default(false),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('credit_cards_user_idx').on(t.userId)]
);

// 13. Credit Card Invoices
export const creditCardInvoices = pgTable(
  'credit_card_invoices',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    creditCardId: integer('credit_card_id')
      .references(() => creditCards.id, { onDelete: 'cascade' })
      .notNull(),
    referenceMonth: text('reference_month').notNull(), // YYYY-MM
    closingDate: text('closing_date').notNull(), // YYYY-MM-DD
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    status: text('status').notNull().default('open'), // 'open' | 'closed' | 'paid' | 'overdue'
    totalCents: bigint('total_cents', { mode: 'number' }).notNull().default(0),
    paidCents: bigint('paid_cents', { mode: 'number' }).notNull().default(0),
    closedAt: timestamp('closed_at'),
    paidAt: timestamp('paid_at'),
    paymentTransactionId: integer('payment_transaction_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('cc_invoices_user_idx').on(t.userId),
    uniqueIndex('cc_invoices_card_month_uidx').on(t.creditCardId, t.referenceMonth),
  ]
);

// 14. Credit Card Installments & Purchases
export const creditCardInstallments = pgTable(
  'credit_card_installments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    creditCardId: integer('credit_card_id')
      .references(() => creditCards.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id')
      .references(() => creditCardInvoices.id, { onDelete: 'cascade' })
      .notNull(),
    purchaseGroupId: text('purchase_group_id').notNull(),
    description: text('description').notNull(),
    installmentNumber: integer('installment_number').notNull().default(1),
    totalInstallments: integer('total_installments').notNull().default(1),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    purchaseDate: text('purchase_date').notNull(), // YYYY-MM-DD
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    notes: text('notes'),
    status: text('status').notNull().default('pending'), // 'pending' | 'billed' | 'paid'
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('cc_inst_user_idx').on(t.userId),
    index('cc_inst_invoice_idx').on(t.invoiceId),
    index('cc_inst_card_idx').on(t.creditCardId),
  ]
);

// 15. Transfers (paired with ledger transactions of type 'transfer' without counting as income/expense)
export const transfers = pgTable(
  'transfers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    fromAccountId: integer('from_account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    toAccountId: integer('to_account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    transferDate: text('transfer_date').notNull(), // YYYY-MM-DD
    description: text('description').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('transfers_user_idx').on(t.userId)]
);

// 16. Transactions (Bank ledger: income, expense, transfer, invoice_payment)
export const transactions = pgTable(
  'transactions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // 'income' | 'expense' | 'transfer_out' | 'transfer_in' | 'invoice_payment'
    description: text('description').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    competenceDate: text('competence_date').notNull(), // YYYY-MM-DD
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    settlementDate: text('settlement_date'), // YYYY-MM-DD | null
    isSettled: boolean('is_settled').notNull().default(true),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    accountId: integer('account_id')
      .references(() => accounts.id, { onDelete: 'cascade' })
      .notNull(),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    paymentMethodId: integer('payment_method_id').references(() => paymentMethods.id, { onDelete: 'set null' }),
    recurrenceType: text('recurrence_type').notNull().default('none'), // 'none' | 'weekly' | 'monthly' | 'yearly'
    recurrenceGroupId: text('recurrence_group_id'),
    installmentNumber: integer('installment_number'),
    totalInstallments: integer('total_installments'),
    installmentGroupId: text('installment_group_id'),
    transferId: integer('transfer_id').references(() => transfers.id, { onDelete: 'cascade' }),
    documentNumber: text('document_number'),
    settlementSource: text('settlement_source'), // e.g. 'overdue_hub'
    notes: text('notes'),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('transactions_user_idx').on(t.userId),
    index('transactions_account_idx').on(t.accountId),
    index('transactions_due_idx').on(t.dueDate),
  ]
);

// 17. Transaction Attachments (up to 10 per transaction, max 10MB each)
export const transactionAttachments = pgTable(
  'transaction_attachments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    transactionId: integer('transaction_id')
      .references(() => transactions.id, { onDelete: 'cascade' })
      .notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    fileDataBase64: text('file_data_base64').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('tx_attachments_user_idx').on(t.userId), index('tx_attachments_tx_idx').on(t.transactionId)]
);

// 17b. Credit Card & Invoice Attachments (documents and card invoices, max 10MB each)
export const creditCardAttachments = pgTable(
  'credit_card_attachments',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    creditCardId: integer('credit_card_id')
      .references(() => creditCards.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id').references(() => creditCardInvoices.id, { onDelete: 'cascade' }),
    attachmentCategory: text('attachment_category').notNull().default('document'), // 'document' | 'invoice'
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    fileDataBase64: text('file_data_base64').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('cc_attachments_user_idx').on(t.userId),
    index('cc_attachments_card_idx').on(t.creditCardId),
    index('cc_attachments_invoice_idx').on(t.invoiceId),
  ]
);

// 18. Accounts Payable
export const accountsPayable = pgTable(
  'accounts_payable',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    description: text('description').notNull(),
    supplierId: integer('supplier_id').references(() => contacts.id, { onDelete: 'set null' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    paidAmountCents: bigint('paid_amount_cents', { mode: 'number' }).notNull().default(0),
    dueDate: text('due_date').notNull(), // YYYY-MM-DD
    paymentDate: text('payment_date'),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // 'pending' | 'scheduled' | 'overdue' | 'paid' | 'partial' | 'cancelled'
    recurrence: text('recurrence').notNull().default('none'),
    notes: text('notes'),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('ap_user_idx').on(t.userId), index('ap_due_idx').on(t.dueDate)]
);

// 19. Accounts Receivable
export const accountsReceivable = pgTable(
  'accounts_receivable',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    description: text('description').notNull(),
    clientId: integer('client_id').references(() => contacts.id, { onDelete: 'set null' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    receivedAmountCents: bigint('received_amount_cents', { mode: 'number' }).notNull().default(0),
    expectedDate: text('expected_date').notNull(), // YYYY-MM-DD
    receivedDate: text('received_date'),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('pending'), // 'pending' | 'scheduled' | 'overdue' | 'received' | 'partial' | 'cancelled'
    recurrence: text('recurrence').notNull().default('none'),
    notes: text('notes'),
    isDemoData: boolean('is_demo_data').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('ar_user_idx').on(t.userId), index('ar_expected_idx').on(t.expectedDate)]
);

// 20. Budgets
export const budgets = pgTable(
  'budgets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    month: text('month').notNull(), // YYYY-MM
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'cascade' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    limitCents: bigint('limit_cents', { mode: 'number' }).notNull(),
    alertThresholds: text('alert_thresholds').notNull().default('[50,70,80,100]'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('budgets_user_idx').on(t.userId)]
);

// 21. Budget Alerts
export const budgetAlerts = pgTable(
  'budget_alerts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    budgetId: integer('budget_id')
      .references(() => budgets.id, { onDelete: 'cascade' })
      .notNull(),
    thresholdPercent: integer('threshold_percent').notNull(),
    triggeredAt: timestamp('triggered_at').defaultNow().notNull(),
    acknowledged: boolean('acknowledged').notNull().default(false),
  },
  (t) => [index('budget_alerts_user_idx').on(t.userId)]
);

// 22. Goals
export const goals = pgTable(
  'goals',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    targetAmountCents: bigint('target_amount_cents', { mode: 'number' }).notNull(),
    currentAmountCents: bigint('current_amount_cents', { mode: 'number' }).notNull().default(0),
    targetDate: text('target_date').notNull(), // YYYY-MM-DD
    description: text('description'),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    color: text('color').notNull().default('#D6B45B'),
    status: text('status').notNull().default('active'), // 'active' | 'completed' | 'paused'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('goals_user_idx').on(t.userId)]
);

// 23. Goal Contributions
export const goalContributions = pgTable(
  'goal_contributions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    goalId: integer('goal_id')
      .references(() => goals.id, { onDelete: 'cascade' })
      .notNull(),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    contributionDate: text('contribution_date').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('goal_contrib_user_idx').on(t.userId), index('goal_contrib_goal_idx').on(t.goalId)]
);

// 24. Assets (Patrimônio)
export const assets = pgTable(
  'assets',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    assetType: text('asset_type').notNull(), // 'imovel' | 'veiculo' | 'investimento' | 'aplicacao' | 'outro'
    currentValueCents: bigint('current_value_cents', { mode: 'number' }).notNull(),
    acquisitionDate: text('acquisition_date'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('assets_user_idx').on(t.userId)]
);

// 25. Liabilities (Passivos)
export const liabilities = pgTable(
  'liabilities',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    liabilityType: text('liability_type').notNull(), // 'financiamento' | 'emprestimo' | 'divida' | 'outro'
    totalBalanceCents: bigint('total_balance_cents', { mode: 'number' }).notNull(),
    interestRate: text('interest_rate'),
    dueDate: text('due_date'),
    notes: text('notes'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('liabilities_user_idx').on(t.userId)]
);

// 26. Notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    type: text('type').notNull(), // 'payable' | 'receivable' | 'due_date' | 'invoice' | 'budget' | 'goal' | 'recurrence' | 'system'
    title: text('title').notNull(),
    message: text('message').notNull(),
    isRead: boolean('is_read').notNull().default(false),
    referenceType: text('reference_type'),
    referenceId: integer('reference_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('notifications_user_idx').on(t.userId)]
);

// 27. Financial Settings
export const financialSettings = pgTable('financial_settings', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  notifyDaysBefore: text('notify_days_before').notNull().default('[0,1,3,7]'),
  browserNotifications: boolean('browser_notifications').notNull().default(false),
  autoCloseInvoices: boolean('auto_close_invoices').notNull().default(true),
  payablesCurrentMonthOnly: boolean('payables_current_month_only').notNull().default(true),
  receivablesCurrentMonthOnly: boolean('receivables_current_month_only').notNull().default(true),
  defaultCurrency: text('default_currency').notNull().default('BRL'),
  fiscalStartDay: integer('fiscal_start_day').notNull().default(1),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 28. System Versions
export const systemVersions = pgTable('system_versions', {
  id: serial('id').primaryKey(),
  version: text('version').notNull().unique(),
  title: text('title').notNull(),
  releaseNotes: text('release_notes').notNull(),
  isMandatory: boolean('is_mandatory').notNull().default(false),
  publishedAt: timestamp('published_at').defaultNow().notNull(),
  publishedByUserId: integer('published_by_user_id').references(() => users.id, { onDelete: 'set null' }),
});

// 29. Audit Logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    justification: text('justification'),
    ipAddress: text('ip_address'),
    metadata: text('metadata'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('audit_logs_user_idx').on(t.userId)]
);

// 30. Transaction Fill Rules (Auto-fill rules for new income/expense entries)
export const transactionFillRules = pgTable(
  'transaction_fill_rules',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    transactionType: text('transaction_type').notNull().default('expense'), // 'income' | 'expense' | 'both'
    matchMode: text('match_mode').notNull().default('contains'), // 'contains' | 'exact' | 'starts_with'
    matchText: text('match_text').notNull().default(''),
    normalizedMatchText: text('normalized_match_text').notNull().default(''),
    matchContactId: integer('match_contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    fillDescription: text('fill_description'),
    amountCents: bigint('amount_cents', { mode: 'number' }),
    accountId: integer('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    subcategoryId: integer('subcategory_id').references(() => subcategories.id, { onDelete: 'set null' }),
    costCenterId: integer('cost_center_id').references(() => costCenters.id, { onDelete: 'set null' }),
    contactId: integer('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    paymentMethodId: integer('payment_method_id').references(() => paymentMethods.id, { onDelete: 'set null' }),
    isSettled: boolean('is_settled'),
    recurrenceType: text('recurrence_type'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    usageCount: integer('usage_count').notNull().default(0),
    lastUsedAt: timestamp('last_used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('tx_fill_rules_user_idx').on(t.userId)]
);

