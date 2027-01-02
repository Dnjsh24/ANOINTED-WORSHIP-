// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import type { Database } from '@/lib/supabase/database.types';
import { setlistCreateCommand, setlistDeleteCommand, setlistSaveCommand, id } from '@/lib/mobile/v2/setlist-command-test-fixture';
import { setlistApplied, setlistDeleteReview, setlistReceiptIdentity as identity } from '@/lib/mobile/v2/setlist-result-test-fixture';
import { setlistConflictValues } from '@/lib/mobile/v2/setlist-results';
import type { MobileSetlistSnapshot } from '@/lib/mobile/v2/setlist-state';
import { applyMobileSetlistCommands, readMobileSetlistDeleteScope } from './setlist-commands';
function client(data: unknown = [setlistApplied(setlistSaveCommand())], status = 200) {
  const calls: unknown[] = [];
  const database = createClient<Database>('https://setlist-command.test', 'synthetic-publishable', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return Response.json(data, { status }); } } });
  return { database, calls };
}
it('binds the bearer client and selected team/member to the named setlist RPC', async () => {
  const { database, calls } = client(); const command = setlistSaveCommand();
  expect(await applyMobileSetlistCommands({ client: database, identity, request: { version: 2, commands: [command] } })).toEqual({ version: 2, identity, results: [setlistApplied(command)] });
  expect(calls).toEqual([{ url: 'https://setlist-command.test/rest/v1/rpc/mobile_apply_setlist_commands', body: { p_team_id: identity.teamId, p_member_id: identity.memberId, p_commands: [command] } }]);
});
it('verifies and replays a standalone 15-song receipt with a PostgreSQL-trimmed key', async () => {
  const command = setlistCreateCommand();
  const first = command.value.slots[0];
  const storedKey = '\u00a0G';
  command.value.slots = Array.from({ length: 15 }, (_, index) => ({
    ...first, localId: id(100 + index), songId: id(200 + index),
    assignedKey: index === 14 ? ` ${storedKey} ` : 'G',
  }));
  const receipt = setlistApplied(command);
  if (receipt.outcome.kind !== 'saved') throw new Error('Expected saved fixture');
  receipt.outcome.snapshot.slots[14].assigned_key = storedKey;
  const { database, calls } = client([receipt]);
  const request = { version: 2 as const, commands: [command] };
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(applyMobileSetlistCommands({ client: database, identity, request })).resolves.toEqual({ version: 2, identity, results: [receipt] });
  }
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
  expect(command.value.slots[14].assignedKey).toBe(` ${storedKey} `);
  receipt.outcome.snapshot.slots[14].assigned_key = 'G';
  await expect(applyMobileSetlistCommands({ client: client([receipt]).database, identity, request })).rejects.toMatchObject({ status: 503 });
});
it('rejects a foreign original base before any database call', async () => {
  const { database, calls } = client(); const command = setlistSaveCommand(); command.baseValue!.record.team_id = id(99); command.baseValue!.linkedEvent = null; command.linkedEventBase = null;
  await expect(applyMobileSetlistCommands({ client: database, identity, request: { version: 2, commands: [command] } })).rejects.toMatchObject({ status: 400 }); expect(calls).toEqual([]);
});
function withDatabaseColumns(snapshot: MobileSetlistSnapshot) {
  return { ...snapshot, record: { ...snapshot.record, extra_parent_column: 'private database value' },
    slots: snapshot.slots.map(slot => ({ ...slot, arrangement_sections: null, extra_slot_column: { private: true } })) };
}
it('projects additive row columns including arrangement_sections from the same stored save receipt on every replay', async () => {
  const command = setlistCreateCommand(); const receipt = setlistApplied(command);
  if (receipt.outcome.kind !== 'saved') throw new Error('Expected saved fixture');
  const raw = { ...receipt, outcome: { ...receipt.outcome, snapshot: withDatabaseColumns(receipt.outcome.snapshot) } };
  const { database, calls } = client([raw]);
  const request = { version: 2 as const, commands: [command] };
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(applyMobileSetlistCommands({ client: database, identity, request })).resolves.toEqual({ version: 2, identity, results: [receipt] });
  }
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
});
it('projects additive row columns from delete receipt siblings, conflict snapshots and remote templates', async () => {
  const command = setlistDeleteCommand(); const receipt = setlistApplied(command);
  if (receipt.outcome.kind !== 'deleted') throw new Error('Expected deleted fixture');
  const request = { version: 2 as const, commands: [command] };
  const rawReceipt = { ...receipt, outcome: { ...receipt.outcome, unlinkedSetlists: receipt.outcome.unlinkedSetlists.map(withDatabaseColumns) } };
  await expect(applyMobileSetlistCommands({ client: client([rawReceipt]).database, identity, request }))
    .resolves.toEqual({ version: 2, identity, results: [receipt] });
  const review = setlistDeleteReview();
  const conflict = { status: 'conflict', type: command.type, commandId: command.commandId, setlistId: command.setlistId,
    payloadHash: receipt.payloadHash, ...setlistConflictValues(command),
    remote: { snapshot: review.snapshot, template: null, deleteReview: review } };
  const snapshot = withDatabaseColumns(review.snapshot);
  const rawConflict = { ...conflict, remote: { ...conflict.remote, snapshot,
    deleteReview: { ...review, snapshot, siblings: review.siblings.map(withDatabaseColumns) } } };
  await expect(applyMobileSetlistCommands({ client: client([rawConflict]).database, identity, request }))
    .resolves.toEqual({ version: 2, identity, results: [conflict] });
  const templateBase = { id: id(50), team_id: identity.teamId, name: 'Sunday', description: null, slots: [{ label: 'Opener', tag: 'Praise' }], created_by: identity.userId, created_at: '2026-10-18T00:00:00Z' };
  const createWithTemplate = { ...setlistCreateCommand(), template: { base: templateBase, placeholders: [{ slotId: id(60), songId: id(61) }] } };
  const createConflict = { status: 'conflict', type: createWithTemplate.type, commandId: createWithTemplate.commandId, setlistId: createWithTemplate.setlistId,
    payloadHash: receipt.payloadHash, ...setlistConflictValues(createWithTemplate),
    remote: { snapshot: null, template: templateBase, deleteReview: null } };
  const rawTemplateConflict = { ...createConflict, remote: { ...createConflict.remote, template: { ...templateBase, extra_template_column: 'db-only' } } };
  await expect(applyMobileSetlistCommands({ client: client([rawTemplateConflict]).database, identity, request: { version: 2, commands: [createWithTemplate] } }))
    .resolves.toEqual({ version: 2, identity, results: [createConflict] });
});
it('projects database rows in deletion reviews and preserves strict envelopes, invariants and known fields', async () => {
  const review = setlistDeleteReview();
  const snapshot = withDatabaseColumns(review.snapshot);
  const raw = { ...review, snapshot, siblings: review.siblings.map(withDatabaseColumns) };
  const read = (data: unknown) => readMobileSetlistDeleteScope({ client: client(data).database, identity, setlistId: id(20) });
  await expect(read(raw)).resolves.toEqual({ version: 2, identity, review });
  const badSlotParent = { ...snapshot, slots: snapshot.slots.map(slot => ({ ...slot, setlist_id: id(99) })) };
  for (const invalid of [
    { ...raw, unexpected: true },
    { ...raw, snapshot: { ...snapshot, unexpected: true } },
    { ...raw, snapshot: badSlotParent },
    { ...raw, snapshot: { ...snapshot, record: { ...snapshot.record, created_at: undefined } } },
    { ...raw, snapshot: { ...snapshot, record: { ...snapshot.record, sync_revision: '3' } } },
  ]) await expect(read(invalid)).rejects.toMatchObject({ status: 503 });
});
it('keeps incoming command bases and RPC receipt envelopes strict', async () => {
  const command = setlistSaveCommand();
  if (!command.baseValue) throw new Error('Expected update fixture');
  const receipt = setlistApplied(command);
  const { database, calls } = client([{ ...receipt, unexpected: true }]);
  await expect(applyMobileSetlistCommands({ client: database, identity,
    request: { version: 2, commands: [{ ...command, baseValue: withDatabaseColumns(command.baseValue) }] } })).rejects.toBeDefined();
  expect(calls).toHaveLength(0);
  await expect(applyMobileSetlistCommands({ client: database, identity, request: { version: 2, commands: [command] } }))
    .rejects.toMatchObject({ status: 503 });
});
it('refuses incomplete, reordered, substituted and semantically wrong confirmations', async () => {
  const first = setlistSaveCommand(); const second = { ...setlistCreateCommand(), commandId: id(82) }; const receipt = setlistApplied(first);
  for (const data of [[], [receipt, receipt], [{ ...receipt, commandId: id(99) }], [{ ...receipt, payloadHash: 'invalid' }]]) {
    await expect(applyMobileSetlistCommands({ client: client(data).database, identity, request: { version: 2, commands: [first] } })).rejects.toMatchObject({ status: 503 });
  }
  await expect(applyMobileSetlistCommands({ client: client([setlistApplied(second), receipt]).database, identity, request: { version: 2, commands: [first, second] } })).rejects.toMatchObject({ status: 503 });
  await expect(applyMobileSetlistCommands({ client: client([setlistApplied(setlistDeleteCommand())]).database, identity, request: { version: 2, commands: [first] } })).rejects.toMatchObject({ status: 503 });
});
it('reports receipt validation stages without logging receipt data or identifiers', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const command = setlistSaveCommand();
  const receipt = setlistApplied(command);
  const request = { version: 2 as const, commands: [command] };
  try {
    await expect(applyMobileSetlistCommands({ client: client([{ ...receipt, payloadHash: 'private-data' }]).database, identity, request }))
      .rejects.toMatchObject({ status: 503 });
    await expect(applyMobileSetlistCommands({ client: client([{ ...receipt, commandId: id(99) }]).database, identity, request }))
      .rejects.toMatchObject({ status: 503 });
    const review = setlistDeleteReview();
    const snapshot = { ...review.snapshot, record: { ...review.snapshot.record, created_at: 'private-data' } };
    await expect(readMobileSetlistDeleteScope({ client: client({ ...review, snapshot }).database, identity, setlistId: id(20) }))
      .rejects.toMatchObject({ status: 503 });
    await expect(readMobileSetlistDeleteScope({ client: client(review).database, identity, setlistId: id(99) }))
      .rejects.toMatchObject({ status: 503 });
    const badLinkedEvent = { ...review.snapshot, linkedEvent: { ...review.snapshot.linkedEvent!, approval_status: 'invalid' } };
    await expect(readMobileSetlistDeleteScope({ client: client({ ...review, snapshot: badLinkedEvent }).database, identity, setlistId: id(20) }))
      .rejects.toMatchObject({ status: 503 });
    expect(warning.mock.calls).toEqual([
      ['Setlist receipt validation failed', { phase: 'shape', issues: [{ code: 'invalid_format', path: [0, 'payloadHash'] }] }],
      ['Setlist receipt validation failed', { phase: 'intent', resultIndex: 0 }],
      ['Setlist deletion review validation failed', { phase: 'shape', issues: [{ code: 'invalid_format', path: ['snapshot', 'record', 'created_at'] }] }],
      ['Setlist deletion review validation failed', { phase: 'scope' }],
      ['Setlist deletion review validation failed', { phase: 'shape', issues: [{ code: 'invalid_value', path: ['snapshot', 'linkedEvent', '?'] }] }],
    ]);
  } finally {
    warning.mockRestore();
  }
});
it('returns complete verified deletion scope including tombstoned sibling setlists', async () => {
  const review = setlistDeleteReview(); review.siblings[0].record.deleted_at = '2026-10-18T00:00:00Z'; const { database, calls } = client(review);
  expect(await readMobileSetlistDeleteScope({ client: database, identity, setlistId: id(20) })).toEqual({ version: 2, identity, review });
  expect(calls).toEqual([{ url: 'https://setlist-command.test/rest/v1/rpc/mobile_read_setlist_delete_scope', body: { p_team_id: identity.teamId, p_member_id: identity.memberId, p_setlist_id: id(20) } }]);
  const wrong = structuredClone(review); wrong.snapshot.record.id = id(99);
  await expect(readMobileSetlistDeleteScope({ client: client(wrong).database, identity, setlistId: id(20) })).rejects.toMatchObject({ status: 503 });
  await expect(readMobileSetlistDeleteScope({ client: client({ ...review, siblings: [] }).database, identity, setlistId: id(20) })).rejects.toMatchObject({ status: 503 });
});
it.each([['42501', 403], ['PGRST301', 401], ['40001', 409], ['40P01', 409], ['22023', 400], ['22P02', 400], ['23514', 400], ['PGRST202', 503]] as const)('maps SQL %s to safe HTTP %s without database details', async (code, status) => {
  for (const action of [() => applyMobileSetlistCommands({ client: client({ code, message: 'secret database detail' }, 400).database, identity, request: { version: 2, commands: [setlistSaveCommand()] } }),
    () => readMobileSetlistDeleteScope({ client: client({ code, message: 'secret database detail' }, 400).database, identity, setlistId: id(20) })]) {
    await expect(action()).rejects.toMatchObject({ status }); await expect(action()).rejects.not.toHaveProperty('message', 'secret database detail');
  }
});
