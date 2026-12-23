import { Component, computed, inject, model, output, signal } from '@angular/core';
import { Schemas, TranslateService } from '@core';
import { DatePipe } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, Observable, of, startWith, switchMap, tap } from 'rxjs';
import { HotToastService } from '@ngxpert/hot-toast';
import { BooksService } from '@features';

@Component({
  selector: 'book-list-item',
  templateUrl: './book-list-item.html',
  imports: [DatePipe],
  host: {
    class:
      'relative flex items-center gap-4 p-4 bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-xl hover:border-blue-200 dark:hover:border-blue-800 hover:shadow-sm transition-all',

    '(document:click)': 'isMenuOpen.set(false)',
  },
})
export class BookListItem {
  private readonly booksService = inject(BooksService);
  private readonly translateService = inject(TranslateService);
  private readonly toast = inject(HotToastService);

  book = model.required<Schemas['BookDto']>();

  delete = output<void>();
  download = output<'original' | 'translated' | 'marked'>();

  isMenuOpen = signal(false);

  progress = toSignal(toObservable(this.book).pipe(switchMap((book) => this.getProgress(book))), {
    initialValue: 0,
  });

  readonly statusLabels: Record<Schemas['BookDto']['status'], string> = {
    uploaded: 'Не перекладено',
    translating: 'Перекладаємо',
    paused: 'Призупинено',
    translated: 'Перекладено',
    error: 'Є помилки',
  };

  /** Підпис кнопки, яка запускає переклад. null означає, що кнопка не потрібна */
  startLabel = computed(() => {
    switch (this.book().status) {
      case 'uploaded':
        return 'Перекласти';
      case 'paused':
        return 'Продовжити';
      case 'error':
        return 'Повторити';
      default:
        return null;
    }
  });

  start() {
    this.translateService
      .start(this.book().name)
      .pipe(switchMap(() => this.refresh()))
      .subscribe({ error: () => this.toast.error('Не вдалося почати переклад.') });
  }

  toggleMenu(event: Event) {
    event.stopPropagation();
    this.isMenuOpen.update((v) => !v);
  }

  getDisplayName(name: string): string {
    return name.split('.').slice(0, -1).join('.') || name;
  }

  private getProgress(book: Schemas['BookDto']): Observable<number> {
    if (book.status !== 'translating') return of(book.progress);

    return this.translateService.trackProgress(book.name).pipe(
      switchMap((event) => ('done' in event ? this.refresh() : of(event.progress))),
      startWith(book.progress),
      catchError(() => of(book.progress)),
    );
  }

  private refresh(): Observable<number> {
    return this.booksService.item(this.book().name).pipe(
      tap((book) => this.book.set(book)),
      map((book) => book.progress),
    );
  }
}
