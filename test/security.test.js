import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, money, hashPassword, verifyPassword, safeEqual } from '../src/utils/security.js';

test('normalisasi nomor Indonesia', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhone('+6281234567890'), '6281234567890');
});
test('hash password dapat diverifikasi dan menolak password salah', () => {
  const hash = hashPassword('contoh-password-kuat');
  assert.equal(verifyPassword('contoh-password-kuat', hash), true);
  assert.equal(verifyPassword('password-salah', hash), false);
});
test('safeEqual membandingkan nilai dan money memformat rupiah', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.match(money(10000), /10\.000/);
});
