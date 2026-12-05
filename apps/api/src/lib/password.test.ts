import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it('哈希后可验证，错误密码失败', async () => {
    const hash = await hashPassword('inkseek-test-password');
    expect(hash.startsWith('pbkdf2$')).toBe(true);
    expect(await verifyPassword('inkseek-test-password', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('同一密码两次哈希不同（随机盐）', async () => {
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a).not.toBe(b);
  });
});
