import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identity, random } from '../public/core.js';
import { protect, unlock, stageCredential, openCredential } from '../public/lock.js';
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

test('a staged device keeps its PIN across a restart and ownership transfer', async () => {
  const { local } = await identity(random());
  const { local: next } = await identity(random());
  const saved = await protect(local, '506728');
  const staged = await stageCredential(await unlock(saved, '506728'), next);
  assert.equal(staged.key.extractable, false);
  assert.equal(staged.token, undefined);
  assert(!JSON.stringify(staged).includes(next.token));
  const active = await unlock(saved, '506728');
  assert.equal((await openCredential(active, staged)).token, next.token);
  assert.equal((await unlock(staged, '506728')).token, next.token);
  await assert.rejects(unlock(staged, '506729'));
});
