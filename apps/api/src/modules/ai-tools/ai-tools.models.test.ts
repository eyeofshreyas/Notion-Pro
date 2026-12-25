import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Summary } from './summary.model.js';
import { FlashcardSet } from './flashcardSet.model.js';
import { Quiz } from './quiz.model.js';
import { ConceptList } from './conceptList.model.js';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

afterEach(async () => {
  await Summary.deleteMany({});
  await FlashcardSet.deleteMany({});
  await Quiz.deleteMany({});
  await ConceptList.deleteMany({});
});

test('Summary document saves with the shared envelope fields', async () => {
  const doc = await Summary.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    sourceType: 'note',
    sourceId: 'n1',
    content: 'a summary',
  });
  expect(doc.sourceType).toBe('note');
  expect(doc.content).toBe('a summary');
});

test('FlashcardSet document saves its cards array', async () => {
  const doc = await FlashcardSet.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    sourceType: 'document',
    sourceId: 'd1',
    cards: [{ front: 'Q', back: 'A' }],
  });
  expect(JSON.parse(JSON.stringify(doc.cards))).toEqual([{ front: 'Q', back: 'A' }]);
});

test('Quiz document saves its questions array', async () => {
  const doc = await Quiz.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    sourceType: 'note',
    sourceId: 'n1',
    questions: [{ question: 'Q', answer: 'A' }],
  });
  expect(JSON.parse(JSON.stringify(doc.questions))).toEqual([{ question: 'Q', answer: 'A' }]);
});

test('ConceptList document saves its concepts array', async () => {
  const doc = await ConceptList.create({
    ownerId: 'u1',
    workspaceId: 'ws1',
    sourceType: 'document',
    sourceId: 'd1',
    concepts: [{ term: 'T', explanation: 'E' }],
  });
  expect(JSON.parse(JSON.stringify(doc.concepts))).toEqual([{ term: 'T', explanation: 'E' }]);
});
