import { Types } from 'mongoose';
import { getNote } from '../notes/note.service.js';
import { getDocument } from '../documents/document.service.js';
import { Summary, type ISummary } from './summary.model.js';
import { FlashcardSet, type IFlashcardSet, type ICard } from './flashcardSet.model.js';
import { Quiz, type IQuiz, type IQuestion } from './quiz.model.js';
import { ConceptList, type IConceptList, type IConcept } from './conceptList.model.js';

export class EmptySourceContentError extends Error {
  constructor() {
    super('The source has no extractable content');
    this.name = 'EmptySourceContentError';
  }
}

// Shared "not found" error for every AI-tool record type (Summary now,
// FlashcardSet/Quiz/ConceptList in Tasks 11-13) — same shape as
// NoteNotFoundError, one class instead of one per model.
export class AiToolRecordNotFoundError extends Error {
  constructor() {
    super('Record not found');
    this.name = 'AiToolRecordNotFoundError';
  }
}

// Defined locally rather than imported from conversations — per the design
// doc, this module solving the same problem a second time doesn't justify a
// shared-errors module yet.
export class ChatServiceUnavailableError extends Error {
  constructor() {
    super('The AI service is unavailable');
    this.name = 'ChatServiceUnavailableError';
  }
}

// Deliberately longer than the AI service's own 60s OpenAI-call timeout, so
// Express never clips a response the AI service was still waiting on —
// mirrors conversation.service.ts's askQuestion.
const AI_TOOL_FETCH_TIMEOUT_MS = 65000;

// Resolves a note/document into the shape every AI tool (summarize,
// flashcards, quiz, key-concepts) needs: its title, workspace, and text
// content. Ownership resolution (and the NoteNotFoundError/
// DocumentNotFoundError it can throw) happens regardless of `requireContent`
// — only the EmptySourceContentError throw below is gated by it. generateX
// flows (Task 10+) pass true; createX/accept flows pass false, since
// accepting an already-generated result only needs to confirm the caller
// still owns the source, not that it still has extractable content right
// now.
export async function resolveSourceForAiTools(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  requireContent: boolean,
): Promise<{ title: string; workspaceId: string; content: string | null }> {
  if (sourceType === 'note') {
    const note = await getNote(ownerId, sourceId);
    if (requireContent && !note.plainText.trim()) {
      throw new EmptySourceContentError();
    }
    return { title: note.title, workspaceId: note.workspaceId, content: note.plainText };
  }

  const doc = await getDocument(ownerId, sourceId);
  if (requireContent && (doc.status !== 'completed' || doc.chunkCount === 0)) {
    throw new EmptySourceContentError();
  }
  return { title: doc.title, workspaceId: doc.workspaceId, content: null };
}

// Generalizes askQuestion's fetch-with-timeout pattern for reuse by every AI
// tool's generate/create call: a rejected fetch (network failure, timeout
// abort) and a non-2xx response both collapse to the same
// ChatServiceUnavailableError rather than propagating as a raw error.
export async function callAiTool(
  toolPath: string,
  body: Record<string, unknown>,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<unknown> {
  const fetchImpl = deps.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(`${deps.aiServiceUrl}/internal/${toolPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': deps.internalServiceSecret,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AI_TOOL_FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new ChatServiceUnavailableError();
  }
  if (!response.ok) {
    throw new ChatServiceUnavailableError();
  }
  // A 200 with a body that isn't valid JSON (proxy error page, empty body,
  // truncated response) is the same failure class as a non-2xx response -
  // it must be caught here, not left to reject uncaught out of
  // response.json() as a raw SyntaxError further up the call stack.
  try {
    return await response.json();
  } catch {
    throw new ChatServiceUnavailableError();
  }
}

export interface SummaryDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

function toSummaryDTO(doc: ISummary & { _id: Types.ObjectId }): SummaryDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    sourceType: doc.sourceType,
    sourceId: doc.sourceId,
    content: doc.content,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function generateSummary(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<{ content: string }> {
  const { workspaceId, content } = await resolveSourceForAiTools(
    ownerId,
    sourceType,
    sourceId,
    true,
  );
  return callAiTool(
    'summarize',
    {
      source_type: sourceType,
      owner_id: ownerId,
      workspace_id: workspaceId,
      source_id: sourceId,
      content,
    },
    deps,
  ) as Promise<{ content: string }>;
}

// requireContent is false here, deliberately: accept only re-verifies the
// caller owns the source, not that it still has extractable content right
// now (the source may have been edited blank since the summary was
// generated) — see resolveSourceForAiTools's doc comment.
export async function createSummary(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  content: string,
): Promise<SummaryDTO> {
  const { workspaceId } = await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const doc = await Summary.create({ ownerId, workspaceId, sourceType, sourceId, content });
  return toSummaryDTO(doc);
}

export async function listSummaries(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
): Promise<SummaryDTO[]> {
  // Re-verifies the caller still owns the source before querying Summary —
  // Summary.find({ ownerId, ... }) alone can't distinguish "no records yet"
  // from "not your source", and would otherwise 200 with [] for someone
  // else's sourceId instead of surfacing a 404 via NoteNotFoundError/
  // DocumentNotFoundError.
  await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const docs = await Summary.find({ ownerId, sourceType, sourceId }).sort({ createdAt: -1 });
  return docs.map(toSummaryDTO);
}

export async function deleteSummary(ownerId: string, recordId: string): Promise<void> {
  if (!Types.ObjectId.isValid(recordId)) {
    throw new AiToolRecordNotFoundError();
  }
  const doc = await Summary.findOneAndDelete({ _id: recordId, ownerId });
  if (!doc) throw new AiToolRecordNotFoundError();
}

export interface FlashcardSetDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  cards: ICard[];
  createdAt: Date;
  updatedAt: Date;
}

function toFlashcardSetDTO(doc: IFlashcardSet & { _id: Types.ObjectId }): FlashcardSetDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    sourceType: doc.sourceType,
    sourceId: doc.sourceId,
    cards: doc.cards,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function generateFlashcards(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<{ cards: ICard[] }> {
  const { workspaceId, content } = await resolveSourceForAiTools(
    ownerId,
    sourceType,
    sourceId,
    true,
  );
  return callAiTool(
    'flashcards',
    {
      source_type: sourceType,
      owner_id: ownerId,
      workspace_id: workspaceId,
      source_id: sourceId,
      content,
    },
    deps,
  ) as Promise<{ cards: ICard[] }>;
}

// requireContent is false here, deliberately: accept only re-verifies the
// caller owns the source, not that it still has extractable content right
// now (the source may have been edited blank since the flashcards were
// generated) — see resolveSourceForAiTools's doc comment.
export async function createFlashcardSet(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  cards: ICard[],
): Promise<FlashcardSetDTO> {
  const { workspaceId } = await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const doc = await FlashcardSet.create({ ownerId, workspaceId, sourceType, sourceId, cards });
  return toFlashcardSetDTO(doc);
}

export async function listFlashcardSets(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
): Promise<FlashcardSetDTO[]> {
  // Re-verifies the caller still owns the source before querying
  // FlashcardSet — see listSummaries's identical comment.
  await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const docs = await FlashcardSet.find({ ownerId, sourceType, sourceId }).sort({ createdAt: -1 });
  return docs.map(toFlashcardSetDTO);
}

export async function deleteFlashcardSet(ownerId: string, recordId: string): Promise<void> {
  if (!Types.ObjectId.isValid(recordId)) {
    throw new AiToolRecordNotFoundError();
  }
  const doc = await FlashcardSet.findOneAndDelete({ _id: recordId, ownerId });
  if (!doc) throw new AiToolRecordNotFoundError();
}

export interface QuizDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  questions: IQuestion[];
  createdAt: Date;
  updatedAt: Date;
}

function toQuizDTO(doc: IQuiz & { _id: Types.ObjectId }): QuizDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    sourceType: doc.sourceType,
    sourceId: doc.sourceId,
    questions: doc.questions,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function generateQuiz(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<{ questions: IQuestion[] }> {
  const { workspaceId, content } = await resolveSourceForAiTools(
    ownerId,
    sourceType,
    sourceId,
    true,
  );
  return callAiTool(
    'quiz',
    {
      source_type: sourceType,
      owner_id: ownerId,
      workspace_id: workspaceId,
      source_id: sourceId,
      content,
    },
    deps,
  ) as Promise<{ questions: IQuestion[] }>;
}

// requireContent is false here, deliberately: accept only re-verifies the
// caller owns the source, not that it still has extractable content right
// now (the source may have been edited blank since the quiz was
// generated) — see resolveSourceForAiTools's doc comment.
export async function createQuiz(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  questions: IQuestion[],
): Promise<QuizDTO> {
  const { workspaceId } = await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const doc = await Quiz.create({ ownerId, workspaceId, sourceType, sourceId, questions });
  return toQuizDTO(doc);
}

export async function listQuizzes(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
): Promise<QuizDTO[]> {
  // Re-verifies the caller still owns the source before querying Quiz —
  // Quiz.find({ ownerId, ... }) alone can't distinguish "no records yet"
  // from "not your source", and would otherwise 200 with [] for someone
  // else's sourceId instead of surfacing a 404 via NoteNotFoundError/
  // DocumentNotFoundError.
  await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const docs = await Quiz.find({ ownerId, sourceType, sourceId }).sort({ createdAt: -1 });
  return docs.map(toQuizDTO);
}

export async function deleteQuiz(ownerId: string, recordId: string): Promise<void> {
  if (!Types.ObjectId.isValid(recordId)) {
    throw new AiToolRecordNotFoundError();
  }
  const doc = await Quiz.findOneAndDelete({ _id: recordId, ownerId });
  if (!doc) throw new AiToolRecordNotFoundError();
}

export interface ConceptListDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  concepts: IConcept[];
  createdAt: Date;
  updatedAt: Date;
}

function toConceptListDTO(doc: IConceptList & { _id: Types.ObjectId }): ConceptListDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    sourceType: doc.sourceType,
    sourceId: doc.sourceId,
    concepts: doc.concepts,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function generateConcepts(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<{ concepts: IConcept[] }> {
  const { workspaceId, content } = await resolveSourceForAiTools(
    ownerId,
    sourceType,
    sourceId,
    true,
  );
  return callAiTool(
    'concepts',
    {
      source_type: sourceType,
      owner_id: ownerId,
      workspace_id: workspaceId,
      source_id: sourceId,
      content,
    },
    deps,
  ) as Promise<{ concepts: IConcept[] }>;
}

export async function createConceptList(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  concepts: IConcept[],
): Promise<ConceptListDTO> {
  const { workspaceId } = await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const doc = await ConceptList.create({ ownerId, workspaceId, sourceType, sourceId, concepts });
  return toConceptListDTO(doc);
}

export async function listConceptLists(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
): Promise<ConceptListDTO[]> {
  await resolveSourceForAiTools(ownerId, sourceType, sourceId, false);
  const docs = await ConceptList.find({ ownerId, sourceType, sourceId }).sort({ createdAt: -1 });
  return docs.map(toConceptListDTO);
}

export async function deleteConceptList(ownerId: string, recordId: string): Promise<void> {
  if (!Types.ObjectId.isValid(recordId)) {
    throw new AiToolRecordNotFoundError();
  }
  const doc = await ConceptList.findOneAndDelete({ _id: recordId, ownerId });
  if (!doc) throw new AiToolRecordNotFoundError();
}
