import { BadRequestException, Injectable } from '@nestjs/common';
import { map, Observable, of, concat, defer, tap, shareReplay, finalize, Subject, takeUntil } from 'rxjs';
import { existsSync, readFileSync } from 'fs';

import { GeminiService, TranslateBookResult } from '../ai/gemini.service';
import { TranslateStorageService } from './translate-storage.service';

import { BookStatus } from '../types/translate.types';
import { TranslateBookDataDto, TranslateBookDoneDto } from './translate-book.dto';

import { splitTextIntoBigChunks } from 'src/utils/text.utils';
import { getTranslatedFilename, userBookFolderPath } from 'src/files/files.utils';

type TranslateEvent = { data: TranslateBookDataDto | TranslateBookDoneDto };

@Injectable()
export class TranslateService {
  // Живе лише в пам'яті: після перезапуску сервера тут порожньо, тому все важливе зберігає TranslateStorageService
  private activeStreams = new Map<string, Observable<TranslateEvent>>();
  private stopSignals = new Map<string, Subject<void>>();

  constructor(
    private readonly storage: TranslateStorageService,
    private readonly geminiService: GeminiService,
  ) {}

  /** Починає або продовжує переклад у фоні. Готові фрагменти не чіпає. Якщо переклад уже йде, нічого не робить */
  start(userId: number, filename: string): void {
    const key = this.getKey(userId, filename);

    if (this.activeStreams.has(key)) return;

    const texts = splitTextIntoBigChunks(readFileSync(this.getExistingPath(userId, filename), 'utf-8'));
    const meta = this.storage.prepare(userId, filename, texts);
    const chunks = texts.map((text, index) => ({ index, text })).filter(({ index }) => meta.chunks[index].status !== 'done');

    console.log(`[Translate ${filename}] Started translating ${chunks.length} of ${texts.length} chunks`);

    const chunkEvents$ = this.geminiService.translateLargeBook(chunks, meta.context).pipe(
      tap(({ chunkIndex }) => console.log(`[Translate ${filename}] Processed chunk ${chunkIndex + 1} of ${texts.length}`)),
      map(({ chunkIndex, result }) => ({ data: this.saveResult(userId, filename, chunkIndex, result) })),
    );

    // defer відкладає код до моменту, коли всі фрагменти вже оброблено
    const summaryEvent$ = defer(() => {
      const isAllDone = this.storage.getMeta(userId, filename)?.chunks.every(({ status }) => status === 'done');

      if (isAllDone) this.storage.assembleBook(userId, filename);

      return of({ data: this.getSummary(userId, filename) });
    });

    const stopSignal$ = new Subject<void>();
    const stream$ = concat(chunkEvents$, summaryEvent$).pipe(
      takeUntil(stopSignal$),
      finalize(() => {
        this.activeStreams.delete(key);
        this.stopSignals.delete(key);
      }),
      shareReplay(1),
    );

    this.activeStreams.set(key, stream$);
    this.stopSignals.set(key, stopSignal$);

    // Саме ця підписка запускає роботу у фоні, незалежно від того, чи хтось дивиться на прогрес
    stream$.subscribe({ error: (error) => console.error(`[Translate ${filename}] Stopped because of an error`, error) });
  }

  /** Лише показує прогрес і ніколи не запускає переклад. Останньою завжди приходить подія з підсумком */
  getStream(userId: number, filename: string): Observable<TranslateEvent> {
    const activeStream = this.activeStreams.get(this.getKey(userId, filename));

    if (activeStream) return activeStream;

    this.getExistingPath(userId, filename);

    return of({ data: this.getSummary(userId, filename) });
  }

  getStatus(userId: number, filename: string): BookStatus {
    return this.activeStreams.has(this.getKey(userId, filename)) ? 'translating' : this.storage.getStatus(userId, filename);
  }

  stopStream(userId: number, filename: string): void {
    const stopSignal$ = this.stopSignals.get(this.getKey(userId, filename));

    if (!stopSignal$) return;

    stopSignal$.next();
    stopSignal$.complete();

    console.log(`[Translate ${filename}] Has been stopped.`);
  }

  private saveResult(userId: number, filename: string, chunkIndex: number, result: TranslateBookResult): TranslateBookDataDto {
    const [data, error] = result;

    const meta = error
      ? this.storage.saveChunkError(userId, filename, chunkIndex, error.errorMessage)
      : this.storage.saveChunk(userId, filename, chunkIndex, data.translation, data.updatedContext);

    return {
      chunkIndex,
      progress: this.storage.getProgress(meta),
      originalFilename: filename,
      translatedFilename: getTranslatedFilename(filename),
      result: error ? { status: 'error', errorMessage: error.errorMessage } : { status: 'success' },
    };
  }

  private getSummary(userId: number, filename: string): TranslateBookDoneDto {
    const meta = this.storage.getMeta(userId, filename);

    return {
      done: true,
      status: this.storage.getStatus(userId, filename),
      progress: this.storage.getProgress(meta),
      errorMessage: this.storage.getErrorMessage(meta),
      originalFilename: filename,
      translatedFilename: getTranslatedFilename(filename),
    };
  }

  private getExistingPath(userId: number, filename: string): string {
    const path = userBookFolderPath(userId, filename, filename);

    if (!existsSync(path)) {
      throw new BadRequestException('Файл ще не готовий або не існує');
    }

    return path;
  }

  private getKey(userId: number, filename: string): string {
    return `${userId}-${filename}`;
  }
}
