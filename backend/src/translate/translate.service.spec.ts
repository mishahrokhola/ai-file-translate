import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { concatMap, defer, from, lastValueFrom, Observable, of, Subject, take } from 'rxjs';

import { GeminiService, TranslateBookResult } from '../ai/gemini.service';
import { TranslateService } from './translate.service';
import { TranslateStorageService } from './translate-storage.service';

import { BookChunk } from '../types/translate.types';
import { userBookFolderPath } from '../files/files.utils';

const USER = 1;
const BOOK = 'book.txt';

/** Підроблений Gemini: замість мережі відповідає "UA:<номер>" і запам'ятовує, що його просили перекласти */
class FakeGemini {
  requested: number[] = [];
  failing = new Set<number>();
  gate: Observable<unknown> = of(null); // чекаємо на нього перед кожним фрагментом

  translateLargeBook(chunks: BookChunk[]): Observable<{ chunkIndex: number; result: TranslateBookResult }> {
    return from(chunks).pipe(
      concatMap(({ index }) =>
        defer(() => {
          this.requested.push(index);
          return this.gate.pipe(take(1));
        }).pipe(
          concatMap(() => {
            const result: TranslateBookResult = this.failing.has(index)
              ? [null, { errorMessage: `Помилка ${index}` }]
              : [{ translation: `<v n="A" m="neutral">UA:${index}</v>`, updatedContext: `ctx${index}` }, null];

            return of({ chunkIndex: index, result });
          }),
        ),
      ),
    );
  }
}

describe('TranslateService', () => {
  let root: string;
  let gemini: FakeGemini;
  let service: TranslateService;

  /** Новий екземпляр сервісу = перезапуск сервера: пам'ять порожня, файли на місці */
  const restartServer = () => {
    gemini = new FakeGemini();
    service = new TranslateService(new TranslateStorageService(), gemini as unknown as GeminiService);
  };

  const writeBook = (text: string) => {
    mkdirSync(userBookFolderPath(USER, BOOK), { recursive: true });
    writeFileSync(userBookFolderPath(USER, BOOK, BOOK), text);
  };

  const readResult = () => readFileSync(userBookFolderPath(USER, BOOK, 'book.ua.txt'), 'utf-8');
  const getSummary = () => lastValueFrom(service.getStream(USER, BOOK));

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'translate-'));
    jest.spyOn(process, 'cwd').mockReturnValue(root);
    jest.spyOn(console, 'log').mockImplementation();
    restartServer();
    writeBook(Array.from({ length: 4 }, (_, i) => `${i} ` + 'x'.repeat(14_000)).join('\n\n')); // рівно 4 фрагменти
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it('should translate all chunks and assemble the book', async () => {
    service.start(USER, BOOK);

    expect((await getSummary()).data).toMatchObject({ done: true, status: 'translated', progress: 100, errorMessage: null });
    expect(readResult()).toBe('UA:0\n\nUA:1\n\nUA:2\n\nUA:3\n\n');
  });

  it('should not start anything when somebody only looks at the book', async () => {
    expect((await getSummary()).data).toMatchObject({ status: 'uploaded', progress: 0 });
    expect(gemini.requested).toEqual([]);
  });

  it('should continue from the same place after a restart', async () => {
    const gate = new Subject<void>();
    gemini.gate = gate;
    service.start(USER, BOOK);
    gate.next();
    gate.next(); // два фрагменти готові, третій у роботі

    expect(service.getStatus(USER, BOOK)).toBe('translating');
    restartServer();
    expect(service.getStatus(USER, BOOK)).toBe('paused');
    expect((await getSummary()).data.progress).toBe(50);

    service.start(USER, BOOK);
    expect(gemini.requested).toEqual([2, 3]);
    expect(readResult()).toBe('UA:0\n\nUA:1\n\nUA:2\n\nUA:3\n\n');
  });

  it('should report failed chunks and retry only them, keeping the order', async () => {
    gemini.failing = new Set([1, 3]);
    service.start(USER, BOOK);

    expect((await getSummary()).data).toMatchObject({
      status: 'error',
      progress: 50,
      errorMessage: 'Не перекладено фрагментів: 2. Помилка 1',
    });
    expect(existsSync(userBookFolderPath(USER, BOOK, 'book.ua.txt'))).toBe(false);

    restartServer();
    service.start(USER, BOOK);
    expect(gemini.requested).toEqual([1, 3]);
    expect(service.getStatus(USER, BOOK)).toBe('translated');
    expect(readResult()).toBe('UA:0\n\nUA:1\n\nUA:2\n\nUA:3\n\n');
  });

  it('should not run the same book twice', () => {
    gemini.gate = new Subject<void>();
    service.start(USER, BOOK);
    service.start(USER, BOOK);

    expect(gemini.requested).toEqual([0]);
  });

  it('should start over when the original file has changed', () => {
    service.start(USER, BOOK);
    writeBook('нова версія');
    service.start(USER, BOOK);

    expect(readResult()).toBe('UA:0\n\n');
  });

  it('should keep books translated by the previous version', () => {
    writeFileSync(
      userBookFolderPath(USER, BOOK, 'meta.json'),
      JSON.stringify({ context: '{}', progress: 100, lastChunk: 3, chunkCount: 4 }),
    );
    writeFileSync(userBookFolderPath(USER, BOOK, 'book.ua.txt'), 'старий переклад');
    writeFileSync(userBookFolderPath(USER, BOOK, 'book.ua.marked.txt'), 'старий переклад');

    expect(service.getStatus(USER, BOOK)).toBe('translated');
  });

  it.each(['../secret', '..', 'a/b', 'a\\b', ''])('should reject "%s" as a book name', (name) => {
    expect(() => service.start(USER, name)).toThrow('Некоректна назва файлу');
  });
});
