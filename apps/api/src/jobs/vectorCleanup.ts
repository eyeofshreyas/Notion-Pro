// Called directly from service-layer code (note.service.ts's trash path, a
// later task) rather than from inside the worker, so — unlike
// noteIngest.job.ts, which receives its AI-service config as injected deps —
// this reads AI_SERVICE_URL/INTERNAL_SERVICE_SECRET straight from
// process.env, same precedent as documentQueue.ts's REDIS_URL read.
async function deleteVectorsAt(path: string): Promise<void> {
  const aiServiceUrl = process.env.AI_SERVICE_URL;
  if (!aiServiceUrl) throw new Error('AI_SERVICE_URL is not set');
  const internalServiceSecret = process.env.INTERNAL_SERVICE_SECRET;
  if (!internalServiceSecret) throw new Error('INTERNAL_SERVICE_SECRET is not set');

  const res = await fetch(`${aiServiceUrl}${path}`, {
    method: 'DELETE',
    headers: { 'X-Internal-Secret': internalServiceSecret },
    // Defensive timeout, not a tuned SLA - this call is awaited inline in
    // the note-trash request path, and without it a hung (not down) AI
    // service would stall that request indefinitely.
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`AI service returned ${res.status} deleting vectors`);
  }
}

export async function deleteSourceVectors(sourceId: string): Promise<void> {
  return deleteVectorsAt(`/internal/notes/${sourceId}/vectors`);
}

export async function deleteDocumentVectors(documentId: string): Promise<void> {
  return deleteVectorsAt(`/internal/documents/${documentId}/vectors`);
}
