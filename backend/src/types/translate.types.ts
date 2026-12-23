export const BOOK_STATUSES = ['uploaded', 'translating', 'paused', 'translated', 'error'] as const;

/**
 * uploaded    — файл завантажено, переклад ще не починали
 * translating — переклад іде прямо зараз
 * paused      — перекладено частину, але зараз нічого не працює (напр. сервер перезапустився)
 * translated  — усі фрагменти готові, книгу зібрано
 * error       — частину фрагментів перекласти не вдалося
 */
export type BookStatus = (typeof BOOK_STATUSES)[number];

/** Фрагмент оригіналу разом із його номером у книзі (рахуємо від 0) */
export type BookChunk = { index: number; text: string };

export type ChunkState = { status: 'pending' | 'done' } | { status: 'error'; errorMessage: string };

/** Вміст meta.json: усе, що треба знати, щоб продовжити переклад після перезапуску */
export type TranslateBookMeta = {
  sourceHash: string; // відбиток оригіналу: якщо файл змінився, старі фрагменти не підходять
  context: string | null; // пам'ять про персонажів і терміни
  chunks: ChunkState[];
};
