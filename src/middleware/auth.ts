import type { Request, Response, NextFunction } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { userProfiles, userSessions, users } from '../db/schema.ts';
import { hashToken } from '../server/cryptoAuth.ts';
import { ensureGlobalSeeds, initializeUserWorkspace } from '../server/seedService.ts';

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  role: string;
  sessionId?: number;
}

export interface AuthRequest extends Request {
  authUser?: AuthUser;
}

export async function authenticateToken(token: string): Promise<AuthUser | null> {
  if (!token) return null;

  // 1. Check KendyWeb Email/Password PostgreSQL session token
  if (token.startsWith('kw_')) {
    const tokenHash = hashToken(token);
    const now = new Date();
    const rows = await db
      .select({
        sessionId: userSessions.id,
        userId: users.id,
        uid: users.uid,
        email: users.email,
        role: users.role,
      })
      .from(userSessions)
      .innerJoin(users, eq(userSessions.userId, users.id))
      .where(
        and(
          eq(userSessions.tokenHash, tokenHash),
          isNull(userSessions.revokedAt),
          gt(userSessions.expiresAt, now)
        )
      )
      .limit(1);

    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      id: row.userId,
      uid: row.uid,
      email: row.email,
      role: row.role,
      sessionId: row.sessionId,
    };
  }

  // 2. Fallback to Firebase Auth ID Token (Google Sign-In)
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    await ensureGlobalSeeds();

    const email = (decoded.email || `${decoded.uid}@firebase.local`).toLowerCase();
    const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);

    if (existing.length > 0) {
      return {
        id: existing[0].id,
        uid: existing[0].uid,
        email: existing[0].email,
        role: existing[0].role,
      };
    }

    const totalUsers = await db.select({ id: users.id }).from(users).limit(1);
    const assignedRole = totalUsers.length === 0 ? 'admin' : 'user';

    const [upserted] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        email,
        role: assignedRole,
        emailVerified: Boolean(decoded.email_verified ?? true),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();

    await db
      .insert(userProfiles)
      .values({
        userId: upserted.id,
        fullName: decoded.name || email.split('@')[0],
        avatarUrl: decoded.picture || null,
        acceptedTermsAt: new Date(),
      })
      .onConflictDoNothing({ target: userProfiles.userId });

    await initializeUserWorkspace(upserted.id);

    return {
      id: upserted.id,
      uid: upserted.uid,
      email: upserted.email,
      role: upserted.role,
    };
  } catch {
    return null;
  }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const user = await authenticateToken(token);
    if (!user) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
    }
    req.authUser = user;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(500).json({ error: 'Erro ao validar autenticação.' });
  }
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.authUser || req.authUser.role !== 'admin') {
    return res.status(403).json({ error: 'Acesso restrito a administradores.' });
  }
  next();
};
