import { hashPassword, verifyPassword } from './password';

test('verifyPassword returns true for the correct password and false for a wrong one', async () => {
  const hash = await hashPassword('correct horse battery staple');
  expect(await verifyPassword(hash, 'correct horse battery staple')).toBe(true);
  expect(await verifyPassword(hash, 'wrong password')).toBe(false);
});

test('hashPassword never returns the plaintext', async () => {
  const hash = await hashPassword('correct horse battery staple');
  expect(hash).not.toContain('correct horse battery staple');
});
