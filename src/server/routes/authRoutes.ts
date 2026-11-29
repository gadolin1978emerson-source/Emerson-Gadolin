import { Router } from 'express';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import crypto from 'node:crypto';
import { db } from '../../db/index.ts';
import {
  accounts,
  accountsPayable,
  accountsReceivable,
  auditLogs,
  bankInstitutions,
  categories,
  creditCardInstallments,
  creditCardInvoices,
  creditCards,
  financialSettings,
  goals,
  notifications,
  passwordResetTokens,
  transactions,
  twoFactorChallenges,
  userProfiles,
  userSessions,
  userTwoFactor,
  users,
} from '../../db/schema.ts';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  validatePasswordStrength,
  verifyPassword,
} from '../cryptoAuth.ts';
import { generateSmsCode } from '../totp.ts';
import { ensureGlobalSeeds, initializeUserWorkspace } from '../seedService.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { emitUserEvent } from '../realtime.ts';
import { computeInvoiceDates, computeInvoiceMonth, splitInstallments } from '../financeRules.ts';

export const authRouter = Router();

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// POST /api/auth/register
authRouter.post('/auth/register', async (req, res) => {
  try {
    await ensureGlobalSeeds();

    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirmPassword || '');
    const acceptedTerms = Boolean(req.body?.acceptedTerms);

    if (fullName.length < 3) {
      return res.status(400).json({ error: 'Informe seu nome completo (mínimo 3 caracteres).' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    }
    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.message });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ error: 'As senhas informadas não conferem.' });
    }
    if (!acceptedTerms) {
      return res.status(400).json({ error: 'É necessário aceitar os Termos de Uso e Política de Privacidade.' });
    }

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'Este e-mail já está cadastrado no KendyWeb.' });
    }

    const existingAny = await db.select({ id: users.id }).from(users).limit(1);
    const role = existingAny.length === 0 ? 'admin' : 'user';

    const { hash, salt } = hashPassword(password);
    const uid = `kw_${crypto.randomUUID()}`;

    const [createdUser] = await db
      .insert(users)
      .values({
        uid,
        email,
        passwordHash: hash,
        passwordSalt: salt,
        role,
        emailVerified: true,
      })
      .returning();

    const [profile] = await db
      .insert(userProfiles)
      .values({
        userId: createdUser.id,
        fullName,
        acceptedTermsAt: new Date(),
        onboardingCompleted: false,
        onboardingStep: 1,
        theme: 'light',
      })
      .returning();

    await initializeUserWorkspace(createdUser.id);

    await db.insert(notifications).values({
      userId: createdUser.id,
      type: 'system',
      title: 'Bem-vindo ao KendyWeb!',
      message: 'Seu ambiente financeiro pessoal foi preparado com categorias e formas de pagamento padrão.',
    });

    await db.insert(auditLogs).values({
      userId: createdUser.id,
      actorUserId: createdUser.id,
      action: 'USER_REGISTERED',
      resourceType: 'user',
      resourceId: String(createdUser.id),
      ipAddress: req.ip || null,
    });

    const rawToken = generateSecureToken('kw_');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db.insert(userSessions).values({
      userId: createdUser.id,
      tokenHash: hashToken(rawToken),
      deviceInfo: String(req.headers['user-agent'] || 'Navegador Web').slice(0, 120),
      rememberMe: true,
      expiresAt,
    });

    return res.status(201).json({
      token: rawToken,
      user: {
        id: createdUser.id,
        uid: createdUser.uid,
        email: createdUser.email,
        role: createdUser.role,
        createdAt: createdUser.createdAt,
        profile,
      },
    });
  } catch (error) {
    console.error('Register error:', error);
    return res.status(500).json({ error: 'Não foi possível criar sua conta. Tente novamente.' });
  }
});

// POST /api/auth/login
authRouter.post('/auth/login', async (req, res) => {
  try {
    await ensureGlobalSeeds();

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const rememberMe = Boolean(req.body?.rememberMe);

    if (!isValidEmail(email) || !password) {
      return res.status(400).json({ error: 'Informe seu e-mail e senha para entrar.' });
    }

    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (found.length === 0) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    const user = found[0];
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(429).json({
        error: `Muitas tentativas inválidas. Aguarde ${mins} minuto(s) e tente novamente.`,
      });
    }

    if (!user.passwordHash || !user.passwordSalt) {
      return res.status(401).json({
        error: 'Esta conta utiliza acesso via Google. Clique em "Entrar com Google" ou redefina sua senha.',
      });
    }

    const valid = verifyPassword(password, user.passwordHash, user.passwordSalt);
    if (!valid) {
      const nextAttempts = user.failedLoginAttempts + 1;
      const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 10 * 60 * 1000) : null;
      await db
        .update(users)
        .set({ failedLoginAttempts: nextAttempts, lockedUntil, updatedAt: new Date() })
        .where(eq(users.id, user.id));
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    await db
      .update(users)
      .set({ failedLoginAttempts: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(users.id, user.id));

    await initializeUserWorkspace(user.id);

    // Check if Two-Factor Authentication (2FA) is enabled
    const [tfa] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, user.id))
      .limit(1);

    if (tfa && tfa.enabled) {
      const challengeToken = generateSecureToken('2fa_');
      const smsCode = tfa.method === 'sms' ? generateSmsCode() : null;
      await db.insert(twoFactorChallenges).values({
        userId: user.id,
        challengeTokenHash: hashToken(challengeToken),
        method: tfa.method,
        rememberMe,
        smsCodeHash: smsCode ? hashToken(smsCode) : null,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });

      return res.json({
        requiresTwoFactor: true,
        challengeToken,
        method: tfa.method,
        maskedPhone: tfa.phoneNumber ? `••••-${tfa.phoneNumber.replace(/\D/g, '').slice(-4)}` : null,
        smsPreviewCode: smsCode,
      });
    }

    const [profile] = await db
      .select()
      .from(userProfiles)
      .where(eq(userProfiles.userId, user.id))
      .limit(1);

    const rawToken = generateSecureToken('kw_');
    const durationMs = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    await db.insert(userSessions).values({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      deviceInfo: String(req.headers['user-agent'] || 'Navegador Web').slice(0, 120),
      rememberMe,
      expiresAt: new Date(Date.now() + durationMs),
    });

    await db.insert(auditLogs).values({
      userId: user.id,
      actorUserId: user.id,
      action: 'USER_LOGIN',
      resourceType: 'session',
      ipAddress: req.ip || null,
    });

    return res.json({
      token: rawToken,
      user: {
        id: user.id,
        uid: user.uid,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        profile,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Erro interno ao realizar login.' });
  }
});

// POST /api/auth/logout
authRouter.post('/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.authUser?.sessionId) {
      await db
        .update(userSessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(userSessions.id, req.authUser.sessionId), eq(userSessions.userId, req.authUser.id)));
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({ error: 'Erro ao encerrar sessão.' });
  }
});

// POST /api/auth/logout-all
authRouter.post('/auth/logout-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.userId, req.authUser!.id), isNull(userSessions.revokedAt)));

    await db.insert(auditLogs).values({
      userId: req.authUser!.id,
      actorUserId: req.authUser!.id,
      action: 'ALL_SESSIONS_REVOKED',
      resourceType: 'session',
      ipAddress: req.ip || null,
    });

    return res.json({ success: true });
  } catch (error) {
    console.error('Logout all error:', error);
    return res.status(500).json({ error: 'Erro ao encerrar sessões.' });
  }
});

// POST /api/auth/forgot-password
authRouter.post('/auth/forgot-password', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Informe um e-mail válido.' });
    }

    const found = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (found.length === 0) {
      return res.json({
        success: true,
        message: 'Se o e-mail estiver cadastrado, um link seguro de recuperação foi gerado.',
      });
    }

    const user = found[0];
    const resetToken = generateSecureToken('rst_');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await db.insert(passwordResetTokens).values({
      userId: user.id,
      tokenHash: hashToken(resetToken),
      expiresAt,
    });

    await db.insert(auditLogs).values({
      userId: user.id,
      actorUserId: user.id,
      action: 'PASSWORD_RESET_REQUESTED',
      resourceType: 'user',
      resourceId: String(user.id),
      ipAddress: req.ip || null,
    });

    return res.json({
      success: true,
      message: 'Link seguro de recuperação gerado com validade de 60 minutos.',
      resetToken,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ error: 'Erro ao solicitar recuperação de senha.' });
  }
});

// POST /api/auth/reset-password
authRouter.post('/auth/reset-password', async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!token) {
      return res.status(400).json({ error: 'Token de recuperação ausente.' });
    }
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.message });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'As senhas não conferem.' });
    }

    const tokenHash = hashToken(token);
    const now = new Date();
    const found = await db
      .select()
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now)
        )
      )
      .limit(1);

    if (found.length === 0) {
      return res.status(400).json({ error: 'Link de recuperação inválido ou expirado.' });
    }

    const resetRecord = found[0];
    const { hash, salt } = hashPassword(newPassword);

    await db
      .update(users)
      .set({
        passwordHash: hash,
        passwordSalt: salt,
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, resetRecord.userId));

    await db
      .update(passwordResetTokens)
      .set({ usedAt: new Date() })
      .where(eq(passwordResetTokens.id, resetRecord.id));

    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(eq(userSessions.userId, resetRecord.userId));

    await db.insert(auditLogs).values({
      userId: resetRecord.userId,
      actorUserId: resetRecord.userId,
      action: 'PASSWORD_RESET_COMPLETED',
      resourceType: 'user',
      resourceId: String(resetRecord.userId),
      ipAddress: req.ip || null,
    });

    return res.json({ success: true, message: 'Senha atualizada com sucesso! Você já pode entrar.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ error: 'Erro ao redefinir senha.' });
  }
});

// GET /api/me
authRouter.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
    const [settings] = await db.select().from(financialSettings).where(eq(financialSettings.userId, userId)).limit(1);

    return res.json({
      id: user.id,
      uid: user.uid,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
      profile,
      settings,
    });
  } catch (error) {
    console.error('Get /me error:', error);
    return res.status(500).json({ error: 'Erro ao carregar perfil do usuário.' });
  }
});

// PATCH /api/me
authRouter.patch('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof req.body?.fullName === 'string' && req.body.fullName.trim().length >= 2) {
      updates.fullName = req.body.fullName.trim();
    }
    if (req.body?.avatarUrl !== undefined) {
      updates.avatarUrl = req.body.avatarUrl ? String(req.body.avatarUrl) : null;
    }
    if (req.body?.theme === 'light' || req.body?.theme === 'dark') {
      updates.theme = req.body.theme;
    }

    const [updated] = await db
      .update(userProfiles)
      .set(updates)
      .where(eq(userProfiles.userId, userId))
      .returning();

    emitUserEvent(userId, 'profile:updated', { profile: updated });
    return res.json(updated);
  } catch (error) {
    console.error('Patch /me error:', error);
    return res.status(500).json({ error: 'Erro ao atualizar perfil.' });
  }
});

// POST /api/me/change-password
authRouter.post('/me/change-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (user.passwordHash && user.passwordSalt) {
      if (!verifyPassword(currentPassword, user.passwordHash, user.passwordSalt)) {
        return res.status(400).json({ error: 'Senha atual incorreta.' });
      }
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.message });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'As novas senhas não conferem.' });
    }

    const { hash, salt } = hashPassword(newPassword);
    await db
      .update(users)
      .set({ passwordHash: hash, passwordSalt: salt, updatedAt: new Date() })
      .where(eq(users.id, userId));

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: 'PASSWORD_CHANGED',
      resourceType: 'user',
      resourceId: String(userId),
      ipAddress: req.ip || null,
    });

    return res.json({ success: true, message: 'Senha alterada com sucesso.' });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Erro ao alterar senha.' });
  }
});

// GET /api/me/sessions
authRouter.get('/me/sessions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessions = await db
      .select({
        id: userSessions.id,
        deviceInfo: userSessions.deviceInfo,
        rememberMe: userSessions.rememberMe,
        expiresAt: userSessions.expiresAt,
        revokedAt: userSessions.revokedAt,
        createdAt: userSessions.createdAt,
      })
      .from(userSessions)
      .where(eq(userSessions.userId, req.authUser!.id))
      .orderBy(desc(userSessions.createdAt))
      .limit(20);

    return res.json(
      sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.authUser?.sessionId,
      }))
    );
  } catch (error) {
    console.error('List sessions error:', error);
    return res.status(500).json({ error: 'Erro ao consultar sessões.' });
  }
});

// DELETE /api/me/sessions/:id
authRouter.delete('/me/sessions/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const sessionId = Number(req.params.id);
    await db
      .update(userSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(userSessions.id, sessionId), eq(userSessions.userId, req.authUser!.id)));
    return res.json({ success: true });
  } catch (error) {
    console.error('Revoke session error:', error);
    return res.status(500).json({ error: 'Erro ao revogar sessão.' });
  }
});

// POST /api/me/request-deletion
authRouter.post('/me/request-deletion', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db
      .update(userProfiles)
      .set({ deletionRequestedAt: new Date(), updatedAt: new Date() })
      .where(eq(userProfiles.userId, userId));

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: 'ACCOUNT_DELETION_REQUESTED',
      resourceType: 'user',
      resourceId: String(userId),
      justification: String(req.body?.reason || 'Solicitação do titular'),
    });

    return res.json({
      success: true,
      message: 'Solicitação de exclusão de conta registrada conforme LGPD.',
    });
  } catch (error) {
    console.error('Request deletion error:', error);
    return res.status(500).json({ error: 'Erro ao registrar solicitação.' });
  }
});

// POST /api/me/onboarding
authRouter.post('/me/onboarding', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const step = Number(req.body?.step || 1);
    const completed = Boolean(req.body?.completed);
    const loadDemo = Boolean(req.body?.loadDemo);

    if (loadDemo) {
      await seedDemoDataForUser(userId);
    }

    const [updated] = await db
      .update(userProfiles)
      .set({
        onboardingStep: step,
        onboardingCompleted: completed,
        updatedAt: new Date(),
      })
      .where(eq(userProfiles.userId, userId))
      .returning();

    emitUserEvent(userId, 'onboarding:updated', { profile: updated });
    return res.json(updated);
  } catch (error) {
    console.error('Onboarding update error:', error);
    return res.status(500).json({ error: 'Erro ao salvar progresso do onboarding.' });
  }
});

// DELETE /api/me/demo-data
authRouter.delete('/me/demo-data', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db.delete(creditCardInstallments).where(and(eq(creditCardInstallments.userId, userId), eq(creditCardInstallments.isDemoData, true)));
    await db.delete(creditCards).where(and(eq(creditCards.userId, userId), eq(creditCards.isDemoData, true)));
    await db.delete(accountsPayable).where(and(eq(accountsPayable.userId, userId), eq(accountsPayable.isDemoData, true)));
    await db.delete(accountsReceivable).where(and(eq(accountsReceivable.userId, userId), eq(accountsReceivable.isDemoData, true)));
    await db.delete(transactions).where(and(eq(transactions.userId, userId), eq(transactions.isDemoData, true)));
    await db.delete(accounts).where(and(eq(accounts.userId, userId), eq(accounts.isDemoData, true)));

    emitUserEvent(userId, 'data:refresh', { reason: 'demo_cleared' });
    return res.json({ success: true });
  } catch (error) {
    console.error('Clear demo data error:', error);
    return res.status(500).json({ error: 'Erro ao remover dados de demonstração.' });
  }
});

async function seedDemoDataForUser(userId: number) {
  const existingAccounts = await db.select().from(accounts).where(eq(accounts.userId, userId));
  if (existingAccounts.length > 0) return;

  const banks = await db.select().from(bankInstitutions);
  const nubank = banks.find((b) => b.code === '260');
  const itau = banks.find((b) => b.code === '341');

  const today = new Date();
  const isoToday = today.toISOString().slice(0, 10);
  const monthPrefix = isoToday.slice(0, 7);

  const [accMain] = await db
    .insert(accounts)
    .values({
      userId,
      institutionId: itau?.id || null,
      name: '[DEMO] Conta Corrente Principal',
      accountType: 'corrente',
      agency: '0412',
      accountNumber: '19842-7',
      initialBalanceCents: 650000,
      initialBalanceDate: `${monthPrefix}-01`,
      color: '#EC7000',
      icon: 'landmark',
      notes: 'Conta bancária de demonstração',
      isDemoData: true,
    })
    .returning();

  const [accDigital] = await db
    .insert(accounts)
    .values({
      userId,
      institutionId: nubank?.id || null,
      name: '[DEMO] Reserva Digital',
      accountType: 'digital',
      initialBalanceCents: 1200000,
      initialBalanceDate: `${monthPrefix}-01`,
      color: '#820AD1',
      icon: 'smartphone',
      notes: 'Reserva de liquidez de demonstração',
      isDemoData: true,
    })
    .returning();

  const userCats = await db.select().from(categories).where(eq(categories.userId, userId));
  const salaryCat = userCats.find((c) => c.name === 'Salário');
  const housingCat = userCats.find((c) => c.name === 'Moradia');
  const foodCat = userCats.find((c) => c.name === 'Alimentação');
  const transportCat = userCats.find((c) => c.name === 'Transporte');

  await db.insert(transactions).values([
    {
      userId,
      type: 'income',
      description: '[DEMO] Salário Mensal',
      amountCents: 980000,
      competenceDate: `${monthPrefix}-05`,
      dueDate: `${monthPrefix}-05`,
      settlementDate: `${monthPrefix}-05`,
      isSettled: true,
      categoryId: salaryCat?.id || null,
      accountId: accMain.id,
      isDemoData: true,
    },
    {
      userId,
      type: 'expense',
      description: '[DEMO] Aluguel e Condomínio',
      amountCents: 285000,
      competenceDate: `${monthPrefix}-10`,
      dueDate: `${monthPrefix}-10`,
      settlementDate: `${monthPrefix}-10`,
      isSettled: true,
      categoryId: housingCat?.id || null,
      accountId: accMain.id,
      isDemoData: true,
    },
    {
      userId,
      type: 'expense',
      description: '[DEMO] Supermercado Mensal',
      amountCents: 124500,
      competenceDate: isoToday,
      dueDate: isoToday,
      settlementDate: isoToday,
      isSettled: true,
      categoryId: foodCat?.id || null,
      accountId: accMain.id,
      isDemoData: true,
    },
    {
      userId,
      type: 'expense',
      description: '[DEMO] Combustível & Pedágio',
      amountCents: 38000,
      competenceDate: isoToday,
      dueDate: isoToday,
      settlementDate: isoToday,
      isSettled: true,
      categoryId: transportCat?.id || null,
      accountId: accDigital.id,
      isDemoData: true,
    },
  ]);

  const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const in3Days = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  await db.insert(accountsPayable).values({
    userId,
    description: '[DEMO] Energia Elétrica',
    amountCents: 26800,
    dueDate: tomorrow,
    accountId: accMain.id,
    categoryId: housingCat?.id || null,
    status: 'pending',
    isDemoData: true,
  });

  await db.insert(accountsReceivable).values({
    userId,
    description: '[DEMO] Projeto de Consultoria',
    amountCents: 220000,
    expectedDate: in3Days,
    accountId: accMain.id,
    categoryId: salaryCat?.id || null,
    status: 'pending',
    isDemoData: true,
  });

  const [card] = await db
    .insert(creditCards)
    .values({
      userId,
      name: '[DEMO] Cartão Black',
      issuerBank: 'Nubank',
      brand: 'mastercard',
      limitTotalCents: 1500000,
      closingDay: 25,
      dueDay: 5,
      paymentAccountId: accMain.id,
      color: '#142B35',
      isDemoData: true,
    })
    .returning();

  const refMonth = computeInvoiceMonth(isoToday, 25);
  const { closingDate, dueDate } = computeInvoiceDates(refMonth, 25, 5);
  const [inv] = await db
    .insert(creditCardInvoices)
    .values({
      userId,
      creditCardId: card.id,
      referenceMonth: refMonth,
      closingDate,
      dueDate,
      status: 'open',
      totalCents: 180000,
    })
    .returning();

  const parts = splitInstallments(180000, 1);
  await db.insert(creditCardInstallments).values({
    userId,
    creditCardId: card.id,
    invoiceId: inv.id,
    purchaseGroupId: `demo_${Date.now()}`,
    description: '[DEMO] Passagem Aérea Nacional',
    installmentNumber: 1,
    totalInstallments: 1,
    amountCents: parts[0],
    purchaseDate: isoToday,
    categoryId: transportCat?.id || null,
    status: 'pending',
    isDemoData: true,
  });

  await db.insert(goals).values({
    userId,
    name: '[DEMO] Reserva de Emergência 6 Meses',
    targetAmountCents: 3000000,
    currentAmountCents: 1200000,
    targetDate: `${today.getFullYear() + 1}-12-31`,
    description: 'Meta de demonstração removível',
    color: '#D6B45B',
    status: 'active',
  });
}
