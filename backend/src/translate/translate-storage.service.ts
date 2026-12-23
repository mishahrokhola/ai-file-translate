import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

import { BookStatus, ChunkState, TranslateBookMeta } from '../types/translate.types';

import { cleanMarkedTags } from '../utils/text.utils';
import { getMarkedFilename, getTranslatedFilename, userBookFolderPath } from '../files/files.utils';

/**
 * Усе, що стосується збереження перекладу на диск. Папка книги виглядає так:
 *
 *   book.txt/
 *     book.txt            оригінал
 *     meta.json           стан кожного фрагмента
 *     chunks/0001.txt     переклад фрагментів, по одному файлу
 *     book.ua.txt         готова книга (з'являється, коли є всі фрагменти)
 *     book.ua.marked.txt  готова книга з тегами <v>
 */
@Injectable()
export class TranslateStorageService {
  /** Повертає null, якщо книгу ще не починали перекладати */
  getMeta(userId: number, filename: string): TranslateBookMeta | null {
    const path = this.metaPath(userId, filename);

    if (!existsSync(path)) return null;

    try {
      const data = JSON.parse(readFileSync(path, 'utf-8')) as TranslateBookMeta | LegacyMeta;

      return 'chunks' in data ? data : this.fromLegacyMeta(data);
    } catch (error) {
      console.error(`[Storage ${filename}] Failed to read meta file`, error);
      return null;
    }
  }

  /** Готує книгу до перекладу: повертає збережений стан або створює новий, якщо книга нова чи змінилася */
  prepare(userId: number, filename: string, texts: string[]): TranslateBookMeta {
    const sourceHash = createHash('sha256').update(JSON.stringify(texts)).digest('hex');
    const saved = this.getMeta(userId, filename);

    if (saved?.sourceHash === sourceHash) {
      // Якщо файл фрагмента зник, перекладемо цей фрагмент ще раз
      const chunks = saved.chunks.map(
        (chunk, index): ChunkState =>
          chunk.status === 'done' && !existsSync(this.chunkPath(userId, filename, index)) ? { status: 'pending' } : chunk,
      );

      return this.saveMeta(userId, filename, { ...saved, chunks });
    }

    const meta = this.saveMeta(userId, filename, {
      sourceHash,
      context: null,
      chunks: texts.map(() => ({ status: 'pending' })),
    });

    rmSync(userBookFolderPath(userId, filename, 'chunks'), { recursive: true, force: true });

    return meta;
  }

  /** Порядок важливий: спершу текст, потім позначка "done". Якщо сервер впаде між ними, фрагмент просто перекладеться ще раз */
  saveChunk(userId: number, filename: string, index: number, translation: string, context: string): TranslateBookMeta {
    mkdirSync(userBookFolderPath(userId, filename, 'chunks'), { recursive: true });
    this.writeFileSafely(this.chunkPath(userId, filename, index), translation);

    return this.updateChunk(userId, filename, index, { status: 'done' }, context);
  }

  saveChunkError(userId: number, filename: string, index: number, errorMessage: string): TranslateBookMeta {
    return this.updateChunk(userId, filename, index, { status: 'error', errorMessage });
  }

  /** Збирає готову книгу з фрагментів. Викликати лише тоді, коли всі вони мають статус "done" */
  assembleBook(userId: number, filename: string): void {
    const meta = this.getMeta(userId, filename)!;
    const parts = meta.chunks.map((_, index) => readFileSync(this.chunkPath(userId, filename, index), 'utf-8'));

    const marked = parts.map((part) => part + '\n\n').join('');
    const clean = parts.map((part) => cleanMarkedTags(part) + '\n\n').join('');

    this.writeFileSafely(userBookFolderPath(userId, filename, getMarkedFilename(filename)), marked);
    this.writeFileSafely(userBookFolderPath(userId, filename, getTranslatedFilename(filename)), clean);
  }

  /** Статус за тим, що лежить на диску. Чи йде переклад прямо зараз, знає лише TranslateService */
  getStatus(userId: number, filename: string): Exclude<BookStatus, 'translating'> {
    const meta = this.getMeta(userId, filename);

    if (!meta) return 'uploaded';
    if (meta.chunks.some(({ status }) => status === 'error')) return 'error';

    const isReady =
      meta.chunks.every(({ status }) => status === 'done') &&
      existsSync(userBookFolderPath(userId, filename, getTranslatedFilename(filename))) &&
      existsSync(userBookFolderPath(userId, filename, getMarkedFilename(filename)));

    return isReady ? 'translated' : 'paused';
  }

  /** Відсоток готових фрагментів. Округлюємо вниз, щоб 100 означало "готово все" */
  getProgress(meta: TranslateBookMeta | null): number {
    if (!meta) return 0;
    if (meta.chunks.length === 0) return 100;

    const doneCount = meta.chunks.filter(({ status }) => status === 'done').length;

    return Math.floor((doneCount / meta.chunks.length) * 100);
  }

  getErrorMessage(meta: TranslateBookMeta | null): string | null {
    const errors = meta?.chunks.flatMap((chunk) => (chunk.status === 'error' ? [chunk.errorMessage] : [])) ?? [];

    return errors.length ? `Не перекладено фрагментів: ${errors.length}. ${errors[0]}` : null;
  }

  private updateChunk(userId: number, filename: string, index: number, state: ChunkState, context?: string): TranslateBookMeta {
    const meta = this.getMeta(userId, filename)!;
    const chunks = meta.chunks.with(index, state);

    return this.saveMeta(userId, filename, { ...meta, chunks, context: context ?? meta.context });
  }

  private saveMeta(userId: number, filename: string, meta: TranslateBookMeta): TranslateBookMeta {
    this.writeFileSafely(this.metaPath(userId, filename), JSON.stringify(meta, null, 2));

    return meta;
  }

  /** Пишемо в тимчасовий файл і перейменовуємо: якщо зникне світло, не лишиться напівзаписаного файлу */
  private writeFileSafely(path: string, content: string): void {
    writeFileSync(`${path}.tmp`, content);
    renameSync(`${path}.tmp`, path);
  }

  private metaPath(userId: number, filename: string): string {
    return userBookFolderPath(userId, filename, 'meta.json');
  }

  private chunkPath(userId: number, filename: string, index: number): string {
    return userBookFolderPath(userId, filename, 'chunks', `${String(index + 1).padStart(4, '0')}.txt`);
  }

  /** Книги, перекладені до появи папки chunks: готові лишаються готовими, незавершені почнуться спочатку */
  private fromLegacyMeta({ progress, chunkCount, context }: LegacyMeta): TranslateBookMeta | null {
    if (progress !== 100) return null;

    return { sourceHash: '', context, chunks: Array.from({ length: chunkCount }, () => ({ status: 'done' })) };
  }
}

type LegacyMeta = { context: string; progress: number; lastChunk: number; chunkCount: number };
