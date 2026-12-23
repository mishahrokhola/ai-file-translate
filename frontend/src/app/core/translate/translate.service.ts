import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Schemas } from '@core/api';

type TranslateBookEvent = Schemas['TranslateBookDataDto'] | Schemas['TranslateBookDoneDto'];

@Injectable({ providedIn: 'root' })
export class TranslateService {
  private http = inject(HttpClient);
  private readonly baseUrl = 'http://localhost:3000/translate';

  /** Починає переклад або продовжує його з місця зупинки */
  start(filename: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/start`, { filename });
  }

  /** Лише стежить за прогресом. Остання подія має поле done і підсумковий статус */
  trackProgress(filename: string): Observable<TranslateBookEvent> {
    return new Observable((subscriber) => {
      const eventSource = new EventSource(
        `${this.baseUrl}/stream?filename=${encodeURIComponent(filename)}`,
      );

      eventSource.onmessage = (event) => {
        const data = JSON.parse(event.data) as TranslateBookEvent;

        subscriber.next(data);

        if ('done' in data) subscriber.complete();
      };

      eventSource.onerror = (error) => {
        // Якщо зв'язок просто обірвався, браузер перепідключиться сам. CLOSED означає, що вже ні
        if (error instanceof MessageEvent || eventSource.readyState === EventSource.CLOSED) {
          subscriber.error(error);
        }
      };

      return () => eventSource.close();
    });
  }
}
