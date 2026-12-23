import { Component, computed, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DecimalPipe } from '@angular/common';

import { FilesService } from '@core/files';
import { ThemeService } from '@core/theme';
import { HotToastService } from '@ngxpert/hot-toast';
import { TranslateService } from '@core/translate';
import { DragDropHandler } from '@core/upload';
import { switchMap } from 'rxjs';

type UploadState = 'IDLE' | 'UPLOADING' | 'TRANSLATING' | 'COMPLETED' | 'ERROR';

@Component({
  selector: 'book-upload',
  templateUrl: './book-upload.html',
  imports: [DragDropHandler, DecimalPipe],
})
export class BookUpload {
  goBack = output<void>();

  themeService = inject(ThemeService);
  private toast = inject(HotToastService);
  private filesService = inject(FilesService);
  private translateService = inject(TranslateService);

  state = signal<UploadState>('IDLE');
  progress = signal(0);
  readyFile = signal<string | null>(null);
  errorMessage = signal<string | null>(null);
  failedFile = signal<string | null>(null); // книга, переклад якої можна продовжити

  isDarkMode = computed(() => this.themeService.theme() === 'dark');

  fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private allowedFileTypes = computed(
    () => this.fileInput()?.nativeElement?.accept?.split(',') ?? [],
  );

  onDrop(event: DragEvent) {
    const file = event.dataTransfer?.files?.[0];

    if (file && !this.isValidFileType(file, this.allowedFileTypes())) {
      const ext = file.name.split('.').pop();
      this.toast.error(`Файли формату ".${ext}" не підтримуються.`);
      return;
    }

    if (file && this.isValidFileType(file, this.allowedFileTypes())) {
      this.handleFile(file);
    }
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    file && this.handleFile(file);
  }

  downloadFile() {
    const filename = this.readyFile();
    filename && this.filesService.download(filename, 'translated');
  }

  restore(filename: string) {
    this.startStreaming(filename);
  }

  startNewFile(): void {
    this.state.set('IDLE');
    this.resetProcess();
  }

  triggerFileInput(): void {
    this.fileInput()?.nativeElement.click();
  }

  private resetProcess() {
    this.progress.set(0);
    this.readyFile.set(null);
    const el = this.fileInput()?.nativeElement;
    if (el) el.value = '';
  }

  private handleFile(file: File): void {
    if (this.state() === 'UPLOADING' || this.state() === 'TRANSLATING') return;

    this.readyFile.set(null);
    this.failedFile.set(null);
    this.progress.set(0);
    this.state.set('UPLOADING');

    this.filesService.upload(file).subscribe({
      next: (res) => this.startStreaming(res.filename),
      error: (error) => {
        this.errorMessage.set('');
        this.state.set('ERROR');

        if (error instanceof HttpErrorResponse && error.status === 0) {
          this.errorMessage.set(
            "Сервер недоступний або немає з'єднання. Перегрузіть сторінку або спробуйте пізніше.",
          );
        }
      },
    });
  }

  private startStreaming(filename: string) {
    this.state.set('TRANSLATING');
    this.failedFile.set(null);

    this.translateService
      .start(filename)
      .pipe(switchMap(() => this.translateService.trackProgress(filename)))
      .subscribe({
        next: (event) => {
          this.progress.set(event.progress);

          if (!('done' in event)) return;

          if (event.status === 'translated') {
            this.readyFile.set(filename);
            this.state.set('COMPLETED');
          } else {
            this.showFailure(filename, event.errorMessage ?? 'Переклад зупинився на півдорозі.');
          }
        },
        error: (err) => {
          console.error('Translate error:', err);
          this.showFailure(filename, "Немає зв'язку із сервером. Уже перекладене збережено.");
        },
      });
  }

  private showFailure(filename: string, message: string) {
    this.state.set('ERROR');
    this.errorMessage.set(message);
    this.failedFile.set(filename);
  }

  private isValidFileType(file: File, allowedTypes: string[]): boolean {
    return allowedTypes.some((type) => {
      if (type.startsWith('.')) {
        return file.name.toLowerCase().endsWith(type.toLowerCase());
      }
      return file.type === type;
    });
  }
}
