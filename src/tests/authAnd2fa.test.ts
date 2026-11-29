import { describe, expect, it } from 'vitest';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  validatePasswordStrength,
  verifyPassword,
} from '../server/cryptoAuth.ts';
import {
  buildOtpAuthUri,
  decodeBase32,
  generateBackupCodes,
  generateBase32Secret,
  generateSmsCode,
  generateTOTP,
  verifyTOTP,
} from '../server/totp.ts';

describe('cryptoAuth — hashing de senha e tokens seguros', () => {
  it('gera hash scrypt único com salt e verifica corretamente', () => {
    const { hash, salt } = hashPassword('KendyWeb2026');
    expect(hash).toHaveLength(128);
    expect(salt).toHaveLength(32);
    expect(verifyPassword('KendyWeb2026', hash, salt)).toBe(true);
    expect(verifyPassword('SenhaErrada1', hash, salt)).toBe(false);
  });

  it('valida força de senha conforme requisitos de segurança', () => {
    expect(validatePasswordStrength('abc123').valid).toBe(false);
    expect(validatePasswordStrength('somenteletras').valid).toBe(false);
    expect(validatePasswordStrength('12345678').valid).toBe(false);
    expect(validatePasswordStrength('Segura123').valid).toBe(true);
  });

  it('gera tokens aleatórios e hash SHA-256 determinístico', () => {
    const tokenA = generateSecureToken('kw_');
    const tokenB = generateSecureToken('kw_');
    expect(tokenA.startsWith('kw_')).toBe(true);
    expect(tokenA).not.toBe(tokenB);
    expect(hashToken(tokenA)).toBe(hashToken(tokenA));
    expect(hashToken(tokenA)).toHaveLength(64);
  });
});

describe('totp & 2FA — autenticador TOTP, SMS e códigos de recuperação', () => {
  it('gera segredo Base32 válido e decodifica corretamente', () => {
    const secret = generateBase32Secret(20);
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    const decoded = decodeBase32(secret);
    expect(decoded.length).toBe(20);
  });

  it('gera e valida códigos TOTP RFC 6238 dentro da janela temporal', () => {
    const secret = generateBase32Secret();
    const now = Date.now();
    const currentCode = generateTOTP(secret, now);
    expect(currentCode).toMatch(/^\d{6}$/);
    expect(verifyTOTP(secret, currentCode)).toBe(true);

    // Código da janela anterior (-30s) também deve ser aceito com window = 1
    const prevCode = generateTOTP(secret, now - 30_000);
    expect(verifyTOTP(secret, prevCode, 1)).toBe(true);

    // Código inválido deve ser rejeitado
    const wrongCode = currentCode === '000000' ? '999999' : '000000';
    expect(verifyTOTP(secret, wrongCode)).toBe(false);
    expect(verifyTOTP(secret, 'abc')).toBe(false);
  });

  it('gera URI otpauth:// compatível com Google Authenticator e Authy', () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    const uri = buildOtpAuthUri('usuario@kendyweb.com', secret, 'KendyWeb');
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=KendyWeb');
  });

  it('gera códigos SMS de 6 dígitos e 8 códigos de recuperação únicos', () => {
    const sms = generateSmsCode();
    expect(sms).toMatch(/^\d{6}$/);

    const backups = generateBackupCodes(8);
    expect(backups).toHaveLength(8);
    for (const code of backups) {
      expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    }
    expect(new Set(backups).size).toBe(8);
  });
});
