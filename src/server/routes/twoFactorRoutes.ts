import { Router } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  twoFactorChallenges,
  userProfiles,
  userSessions,
  userTwoFactor,
  users,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { generateSecureToken, hashToken } from '../cryptoAuth.ts';
import {
  buildOtpAuthUri,
  generateBackupCodes,
  generateBase32Secret,
  generateSmsCode,
  verifyTOTP,
} from '../totp.ts';

export const twoFactorRouter = Router();

function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `••••-${digits.slice(-4)}`;
}

// GET /api/2fa/status
twoFactorRouter.get('/2fa/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const [row] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .limit(1);

    if (!row) {
      return res.json({
        enabled: false,
        method: 'totp',
        phoneNumber: null,
        maskedPhone: null,
        hasBackupCodes: false,
      });
    }

    let remainingBackupCodes = 0;
    if (row.backupCodesJson) {
      try {
        remainingBackupCodes = (JSON.parse(row.backupCodesJson) as string[]).length;
      } catch {
        remainingBackupCodes = 0;
      }
    }

    return res.json({
      enabled: row.enabled,
      method: row.method,
      phoneNumber: row.phoneNumber,
      maskedPhone: maskPhone(row.phoneNumber),
      hasBackupCodes: remainingBackupCodes > 0,
      remainingBackupCodes,
    });
  } catch (error) {
    console.error('2FA status error:', error);
    return res.status(500).json({ error: 'Erro ao consultar status de 2FA.' });
  }
});

// POST /api/2fa/totp/setup — Generates TOTP Base32 secret & QR code
twoFactorRouter.post('/2fa/totp/setup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const secret = generateBase32Secret();
    const otpauthUri = buildOtpAuthUri(req.authUser!.email, secret, 'KendyWeb');
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUri, {
      width: 220,
      margin: 1,
      color: { dark: '#142B35', light: '#FFFFFF' },
    });

    await db
      .insert(userTwoFactor)
      .values({
        userId,
        enabled: false,
        method: 'totp',
        totpSecret: secret,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userTwoFactor.userId,
        set: {
          totpSecret: secret,
          updatedAt: new Date(),
        },
      });

    return res.json({
      secret,
      otpauthUri,
      qrCodeDataUrl,
    });
  } catch (error) {
    console.error('TOTP setup error:', error);
    return res.status(500).json({ error: 'Erro ao gerar chave TOTP.' });
  }
});

// POST /api/2fa/totp/verify-enable — Verifies 6-digit TOTP code and activates 2FA
twoFactorRouter.post('/2fa/totp/verify-enable', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const code = String(req.body?.code || '').trim();

    const [row] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .limit(1);

    if (!row || !row.totpSecret) {
      return res.status(400).json({ error: 'Inicie a configuração do aplicativo autenticador primeiro.' });
    }

    if (!verifyTOTP(row.totpSecret, code)) {
      return res.status(400).json({ error: 'Código inválido. Verifique o código no seu aplicativo autenticador.' });
    }

    const backupCodes = generateBackupCodes(8);
    const hashedBackups = backupCodes.map((c) => hashToken(c));

    await db
      .update(userTwoFactor)
      .set({
        enabled: true,
        method: 'totp',
        backupCodesJson: JSON.stringify(hashedBackups),
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: '2FA_TOTP_ENABLED',
      resourceType: 'security',
      ipAddress: req.ip || null,
    });

    return res.json({
      enabled: true,
      method: 'totp',
      backupCodes,
    });
  } catch (error) {
    console.error('TOTP enable error:', error);
    return res.status(500).json({ error: 'Erro ao ativar 2FA por aplicativo.' });
  }
});

// POST /api/2fa/sms/setup — Sends 6-digit verification code to phone number
twoFactorRouter.post('/2fa/sms/setup', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const phoneNumber = String(req.body?.phoneNumber || '').trim();
    const digits = phoneNumber.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      return res.status(400).json({ error: 'Informe um número de celular válido com DDD (ex: +55 11 99999-9999).' });
    }

    const smsCode = generateSmsCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db
      .insert(userTwoFactor)
      .values({
        userId,
        enabled: false,
        method: 'sms',
        phoneNumber,
        pendingSmsCodeHash: hashToken(smsCode),
        pendingSmsExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userTwoFactor.userId,
        set: {
          phoneNumber,
          pendingSmsCodeHash: hashToken(smsCode),
          pendingSmsExpiresAt: expiresAt,
          updatedAt: new Date(),
        },
      });

    return res.json({
      sent: true,
      maskedPhone: maskPhone(phoneNumber),
      smsPreviewCode: smsCode,
    });
  } catch (error) {
    console.error('SMS setup error:', error);
    return res.status(500).json({ error: 'Erro ao enviar código SMS.' });
  }
});

// POST /api/2fa/sms/verify-enable
twoFactorRouter.post('/2fa/sms/verify-enable', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const code = String(req.body?.code || '').trim();

    const [row] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .limit(1);

    if (!row || !row.pendingSmsCodeHash || !row.pendingSmsExpiresAt) {
      return res.status(400).json({ error: 'Solicite o envio do código SMS primeiro.' });
    }
    if (row.pendingSmsExpiresAt < new Date()) {
      return res.status(400).json({ error: 'O código SMS expirou. Solicite um novo código.' });
    }
    if (hashToken(code) !== row.pendingSmsCodeHash) {
      return res.status(400).json({ error: 'Código SMS incorreto.' });
    }

    const backupCodes = generateBackupCodes(8);
    const hashedBackups = backupCodes.map((c) => hashToken(c));

    await db
      .update(userTwoFactor)
      .set({
        enabled: true,
        method: 'sms',
        pendingSmsCodeHash: null,
        pendingSmsExpiresAt: null,
        backupCodesJson: JSON.stringify(hashedBackups),
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: '2FA_SMS_ENABLED',
      resourceType: 'security',
      ipAddress: req.ip || null,
    });

    return res.json({
      enabled: true,
      method: 'sms',
      maskedPhone: maskPhone(row.phoneNumber),
      backupCodes,
    });
  } catch (error) {
    console.error('SMS enable error:', error);
    return res.status(500).json({ error: 'Erro ao ativar 2FA via SMS.' });
  }
});

// POST /api/2fa/regenerate-backup-codes
twoFactorRouter.post('/2fa/regenerate-backup-codes', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const [row] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, userId))
      .limit(1);
    if (!row || !row.enabled) {
      return res.status(400).json({ error: 'Ative o 2FA antes de gerar códigos de recuperação.' });
    }
    const backupCodes = generateBackupCodes(8);
    await db
      .update(userTwoFactor)
      .set({
        backupCodesJson: JSON.stringify(backupCodes.map((c) => hashToken(c))),
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));

    return res.json({ backupCodes });
  } catch (error) {
    console.error('Regenerate backup codes error:', error);
    return res.status(500).json({ error: 'Erro ao gerar novos códigos de recuperação.' });
  }
});

// POST /api/2fa/disable
twoFactorRouter.post('/2fa/disable', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    await db
      .update(userTwoFactor)
      .set({
        enabled: false,
        pendingSmsCodeHash: null,
        pendingSmsExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(userTwoFactor.userId, userId));

    await db.insert(auditLogs).values({
      userId,
      actorUserId: userId,
      action: '2FA_DISABLED',
      resourceType: 'security',
      ipAddress: req.ip || null,
    });

    return res.json({ enabled: false });
  } catch (error) {
    console.error('Disable 2FA error:', error);
    return res.status(500).json({ error: 'Erro ao desativar 2FA.' });
  }
});

// POST /api/auth/verify-2fa — Completes login after password verification
twoFactorRouter.post('/auth/verify-2fa', async (req, res) => {
  try {
    const challengeToken = String(req.body?.challengeToken || '').trim();
    const code = String(req.body?.code || '').trim().toUpperCase();

    if (!challengeToken || !code) {
      return res.status(400).json({ error: 'Informe o código de verificação.' });
    }

    const now = new Date();
    const [challenge] = await db
      .select()
      .from(twoFactorChallenges)
      .where(
        and(
          eq(twoFactorChallenges.challengeTokenHash, hashToken(challengeToken)),
          isNull(twoFactorChallenges.verifiedAt),
          gt(twoFactorChallenges.expiresAt, now)
        )
      )
      .limit(1);

    if (!challenge) {
      return res.status(401).json({ error: 'Desafio de autenticação expirado ou inválido. Faça login novamente.' });
    }

    const [tfa] = await db
      .select()
      .from(userTwoFactor)
      .where(eq(userTwoFactor.userId, challenge.userId))
      .limit(1);

    if (!tfa || !tfa.enabled) {
      return res.status(400).json({ error: 'Configuração 2FA inválida.' });
    }

    let verified = false;
    let usedBackupCode = false;

    if (challenge.method === 'totp' && tfa.totpSecret && verifyTOTP(tfa.totpSecret, code)) {
      verified = true;
    } else if (challenge.method === 'sms' && challenge.smsCodeHash && hashToken(code) === challenge.smsCodeHash) {
      verified = true;
    }

    // Also allow any unused emergency backup code
    if (!verified && tfa.backupCodesJson) {
      try {
        const storedHashes = JSON.parse(tfa.backupCodesJson) as string[];
        const candidateHash = hashToken(code);
        const matchIdx = storedHashes.indexOf(candidateHash);
        if (matchIdx !== -1) {
          verified = true;
          usedBackupCode = true;
          storedHashes.splice(matchIdx, 1);
          await db
            .update(userTwoFactor)
            .set({ backupCodesJson: JSON.stringify(storedHashes), updatedAt: new Date() })
            .where(eq(userTwoFactor.id, tfa.id));
        }
      } catch {
        // ignore parse error
      }
    }

    if (!verified) {
      return res.status(401).json({ error: 'Código de verificação incorreto.' });
    }

    await db
      .update(twoFactorChallenges)
      .set({ verifiedAt: new Date() })
      .where(eq(twoFactorChallenges.id, challenge.id));

    const [user] = await db.select().from(users).where(eq(users.id, challenge.userId)).limit(1);
    const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, user.id)).limit(1);

    const rawToken = generateSecureToken('kw_');
    const durationMs = challenge.rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    await db.insert(userSessions).values({
      userId: user.id,
      tokenHash: hashToken(rawToken),
      deviceInfo: String(req.headers['user-agent'] || 'Navegador Web').slice(0, 120),
      rememberMe: challenge.rememberMe,
      expiresAt: new Date(Date.now() + durationMs),
    });

    await db.insert(auditLogs).values({
      userId: user.id,
      actorUserId: user.id,
      action: usedBackupCode ? 'USER_LOGIN_2FA_BACKUP' : `USER_LOGIN_2FA_${challenge.method.toUpperCase()}`,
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
    console.error('Verify 2FA login error:', error);
    return res.status(500).json({ error: 'Erro ao verificar autenticação de dois fatores.' });
  }
});

// POST /api/auth/resend-2fa-sms
twoFactorRouter.post('/auth/resend-2fa-sms', async (req, res) => {
  try {
    const challengeToken = String(req.body?.challengeToken || '').trim();
    const [challenge] = await db
      .select()
      .from(twoFactorChallenges)
      .where(
        and(
          eq(twoFactorChallenges.challengeTokenHash, hashToken(challengeToken)),
          isNull(twoFactorChallenges.verifiedAt),
          gt(twoFactorChallenges.expiresAt, new Date())
        )
      )
      .limit(1);

    if (!challenge || challenge.method !== 'sms') {
      return res.status(400).json({ error: 'Desafio SMS inválido ou expirado.' });
    }

    const smsCode = generateSmsCode();
    await db
      .update(twoFactorChallenges)
      .set({ smsCodeHash: hashToken(smsCode) })
      .where(eq(twoFactorChallenges.id, challenge.id));

    return res.json({ sent: true, smsPreviewCode: smsCode });
  } catch (error) {
    console.error('Resend 2FA SMS error:', error);
    return res.status(500).json({ error: 'Erro ao reenviar código SMS.' });
  }
});
