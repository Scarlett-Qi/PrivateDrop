import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identity, random } from '../public/core.js';
import { protect, unlock } from '../public/lock.js';
test('PIN protects the API credential, preserving non-exportable device keys', async () => {
  const { local } = await identity(random());
  const saved = await protect(local, '506728');
  assert.equal(saved.key.extractable, false);
  assert.equal(saved.token, undefined);
  assert(!JSON.stringify(saved).includes(local.token));
  assert.equal((await unlock(saved, '506728')).token, local.token);
  await assert.rejects(unlock(saved, '506729'));
  await assert.rejects(unlock({ ...saved, id: random(16) }, '506728'));
  await assert.rejects(protect(local, '12345'));
  await assert.rejects(protect(local, 'abcdef'));
});
