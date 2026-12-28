test('DELETEs the AI service vectors endpoint for the given source id', async () => {
  process.env.AI_SERVICE_URL = 'http://ai';
  process.env.INTERNAL_SERVICE_SECRET = 's';
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  const { deleteSourceVectors } = await import('./vectorCleanup');
  await deleteSourceVectors('n1');

  expect(fetchMock).toHaveBeenCalledWith(
    'http://ai/internal/notes/n1/vectors',
    expect.objectContaining({ method: 'DELETE', headers: { 'X-Internal-Secret': 's' } }),
  );
});

test('throws a clear error when AI_SERVICE_URL is not set', async () => {
  delete process.env.AI_SERVICE_URL;
  process.env.INTERNAL_SERVICE_SECRET = 's';

  const { deleteSourceVectors } = await import('./vectorCleanup');

  await expect(deleteSourceVectors('n1')).rejects.toThrow('AI_SERVICE_URL is not set');
});

test('throws a clear error when INTERNAL_SERVICE_SECRET is not set', async () => {
  process.env.AI_SERVICE_URL = 'http://ai';
  delete process.env.INTERNAL_SERVICE_SECRET;

  const { deleteSourceVectors } = await import('./vectorCleanup');

  await expect(deleteSourceVectors('n1')).rejects.toThrow('INTERNAL_SERVICE_SECRET is not set');
});

test('throws when the AI service responds with a non-ok status', async () => {
  process.env.AI_SERVICE_URL = 'http://ai';
  process.env.INTERNAL_SERVICE_SECRET = 's';
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
  vi.stubGlobal('fetch', fetchMock);

  const { deleteSourceVectors } = await import('./vectorCleanup');

  await expect(deleteSourceVectors('n1')).rejects.toThrow();
});

test('passes a request timeout to fetch so a hung AI service cannot stall this call forever', async () => {
  process.env.AI_SERVICE_URL = 'http://ai';
  process.env.INTERNAL_SERVICE_SECRET = 's';
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  const { deleteSourceVectors } = await import('./vectorCleanup');
  await deleteSourceVectors('n1');

  const [, opts] = fetchMock.mock.calls[0];
  expect(opts.signal).toBeInstanceOf(AbortSignal);
});

test('deleteDocumentVectors DELETEs the documents vectors endpoint for the given id', async () => {
  process.env.AI_SERVICE_URL = 'http://ai';
  process.env.INTERNAL_SERVICE_SECRET = 's';
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);

  const { deleteDocumentVectors } = await import('./vectorCleanup');
  await deleteDocumentVectors('d1');

  expect(fetchMock).toHaveBeenCalledWith(
    'http://ai/internal/documents/d1/vectors',
    expect.objectContaining({ method: 'DELETE', headers: { 'X-Internal-Secret': 's' } }),
  );
});
