import { describe, expect, it } from 'vitest';
import { assertPassword, hashPassword, normalizeEmail, verifyPassword } from '../src/password';

describe('password hashing', () => {
  it('stores a scrypt hash and verifies the original password only', async () => {
    const encoded = await hashPassword('correct horse');
    expect(encoded.startsWith('scrypt$')).toBe(true);
    expect(encoded.includes('correct horse')).toBe(false);
    expect(await verifyPassword('correct horse', encoded)).toBe(true);
    expect(await verifyPassword('wrong horse', encoded)).toBe(false);
    expect(await verifyPassword('correct horse', 'plaintext')).toBe(false);
  });

  it('normalizes email and rejects bad passwords', () => {
    expect(normalizeEmail('  Ada@Example.COM ')).toBe('ada@example.com');
    expect(() => normalizeEmail('not-an-email')).toThrow();
    expect(assertPassword('secret1')).toBe('secret1');
    expect(() => assertPassword('12345')).toThrow();
  });
});
