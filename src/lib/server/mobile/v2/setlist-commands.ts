import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database, Json } from '@/lib/supabase/database.types';
import { assertMobileSetlistCommandScope, mobileSetlistCommandsRequestSchema } from '@/lib/mobile/v2/setlist-commands';
import { assertMobileSetlistResult, mobileSetlistCommandsResponseSchema, mobileSetlistDeleteReviewSchema, mobileSetlistDeleteReviewResponseSchema, mobileSetlistResultSchema } from '@/lib/mobile/v2/setlist-results';
import { mobileSetlistRowSchema, mobileSetlistSlotRowSchema, mobileSetlistSnapshotSchema, mobileSetlistTemplateRowSchema } from '@/lib/mobile/v2/setlist-state';
import { mobileWorkflowIdentitySchema } from '@/lib/mobile/v2/workflow-commands';
import { MobileApiError } from '../context';

type SetlistCommandDatabase = Omit<Database, 'public'> & { public: Database['public'] & { Functions: Database['public']['Functions'] & {
  mobile_apply_setlist_commands: { Args: { p_team_id: string; p_member_id: string; p_commands: Json }; Returns: Json };
  mobile_read_setlist_delete_scope: { Args: { p_team_id: string; p_member_id: string; p_setlist_id: string }; Returns: Json };
} } };
type Identity = z.infer<typeof mobileWorkflowIdentitySchema>;

// SQL snapshots include full rows, including in immutable receipts stored before this API read.
// Project only these raw tables to the wire contract. Preserve all enclosing checks and command echoes.
export const databaseSetlistSnapshotSchema = mobileSetlistSnapshotSchema.safeExtend({
  record: mobileSetlistRowSchema.strip(),
  slots: z.array(mobileSetlistSlotRowSchema.strip()),
});
export const databaseSetlistTemplateRowSchema = mobileSetlistTemplateRowSchema.strip();
const databaseDeleteReviewSchema = mobileSetlistDeleteReviewSchema.safeExtend({
  snapshot: databaseSetlistSnapshotSchema,
  siblings: z.array(databaseSetlistSnapshotSchema),
});
const [applied, conflict, rejected, blocked] = mobileSetlistResultSchema.options;
const [saved, deleted] = applied.shape.outcome.options;
export const databaseSetlistResultSchema = z.discriminatedUnion('status', [
  applied.safeExtend({ outcome: z.discriminatedUnion('kind', [
    saved.safeExtend({ snapshot: databaseSetlistSnapshotSchema }),
    deleted.safeExtend({ unlinkedSetlists: z.array(databaseSetlistSnapshotSchema) }),
  ]) }),
  conflict.safeExtend({ remote: conflict.shape.remote.safeExtend({
    snapshot: databaseSetlistSnapshotSchema.nullable(),
    template: databaseSetlistTemplateRowSchema.nullable(),
    deleteReview: databaseDeleteReviewSchema.nullable(),
  }) }),
  rejected,
  blocked,
]);
const diagnosticFields = new Set([
  ...Object.keys(mobileSetlistRowSchema.shape), ...Object.keys(mobileSetlistSlotRowSchema.shape),
  ...Object.keys(mobileSetlistTemplateRowSchema.shape),
  ...Object.keys(applied.shape), ...Object.keys(conflict.shape),
  ...Object.keys(saved.shape), ...Object.keys(deleted.shape), ...Object.keys(conflict.shape.remote.shape),
  ...Object.keys(mobileSetlistDeleteReviewSchema.shape), ...Object.keys(mobileSetlistSnapshotSchema.shape),
]);
function validationIssues(error: z.ZodError) {
  return error.issues.slice(0, 5).map(({ code, path }) => ({
    code,
    path: path.slice(0, 8).map(part => typeof part === 'number' || (typeof part === 'string' && diagnosticFields.has(part)) ? part : '?'),
  }));
}

function verifiedIdentity(input: Identity) { return mobileWorkflowIdentitySchema.parse({ userId: input.userId, teamId: input.teamId, memberId: input.memberId }); }
function throwDatabaseError(code: string): never {
  if (['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(code)) throw new MobileApiError(code === '42501' ? 403 : 401, 'permission', 'Reopen the matching account and team. Saved work is retained.');
  if (['40001', '40P01'].includes(code)) throw new MobileApiError(409, 'retry', 'Another change is in progress. Retry with the same command IDs.');
  if (['22023', '22P02', '22007', '22008', '23514', '22003'].includes(code)) throw new MobileApiError(400, 'validation', 'Review this setlist change. Saved work is retained.');
  throw new MobileApiError(503, 'unavailable', 'Setlist synchronization is unavailable. Saved work is retained.');
}
export async function applyMobileSetlistCommands(input: { client: SupabaseClient<Database>; identity: Identity; request: z.infer<typeof mobileSetlistCommandsRequestSchema> }) {
  const request = mobileSetlistCommandsRequestSchema.parse(input.request); const identity = verifiedIdentity(input.identity);
  try { request.commands.forEach(command => assertMobileSetlistCommandScope(command, identity.teamId)); }
  catch { throw new MobileApiError(400, 'validation', 'This setlist base belongs to another workspace. Keep its original draft.'); }
  const response = await (input.client as SupabaseClient<SetlistCommandDatabase>).rpc('mobile_apply_setlist_commands', {
    p_team_id: identity.teamId, p_member_id: identity.memberId, p_commands: request.commands as Json,
  });
  if (response.error) throwDatabaseError(response.error.code);
  const parsed = z.array(databaseSetlistResultSchema).length(request.commands.length).safeParse(response.data);
  const unverified = () => new MobileApiError(503, 'unavailable', 'Setlist confirmation could not be verified. Retry with the same command IDs.');
  if (!parsed.success) {
    console.warn('Setlist receipt validation failed', {
      phase: 'shape',
      issues: validationIssues(parsed.error),
    });
    throw unverified();
  }
  for (const [resultIndex, result] of parsed.data.entries()) {
    try { assertMobileSetlistResult(request.commands[resultIndex], identity, result); }
    catch {
      console.warn('Setlist receipt validation failed', { phase: 'intent', resultIndex });
      throw unverified();
    }
  }
  return mobileSetlistCommandsResponseSchema.parse({ version: 2, identity, results: parsed.data });
}

/** Includes tombstoned siblings that the active editor cache cannot enumerate. Reading never approves a deletion. */
export async function readMobileSetlistDeleteScope(input: { client: SupabaseClient<Database>; identity: Identity; setlistId: string }) {
  const identity = verifiedIdentity(input.identity); const setlistId = z.uuid().parse(input.setlistId);
  const response = await (input.client as SupabaseClient<SetlistCommandDatabase>).rpc('mobile_read_setlist_delete_scope', {
    p_team_id: identity.teamId, p_member_id: identity.memberId, p_setlist_id: setlistId,
  });
  if (response.error) throwDatabaseError(response.error.code);
  const parsed = databaseDeleteReviewSchema.safeParse(response.data);
  if (!parsed.success || parsed.data.snapshot.record.id !== setlistId || parsed.data.snapshot.record.team_id !== identity.teamId) {
    console.warn('Setlist deletion review validation failed', parsed.success ? { phase: 'scope' } : {
      phase: 'shape', issues: validationIssues(parsed.error),
    });
    throw new MobileApiError(503, 'unavailable', 'The complete deletion scope could not be verified. Keep the setlist and its draft.');
  }
  return mobileSetlistDeleteReviewResponseSchema.parse({ version: 2, identity, review: parsed.data });
}
