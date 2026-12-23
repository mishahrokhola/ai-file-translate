import { Injectable } from '@nestjs/common';
import { existsSync, readdirSync, rmSync } from 'fs';

import { BookDto } from './book.dto';

import { FilesService } from '../files/files.service';
import { TranslateService } from '../translate/translate.service';
import { TranslateStorageService } from '../translate/translate-storage.service';

import { userBooksPath, userBookFolderPath, getTranslatedFilename, getMarkedFilename } from '../files/files.utils';

@Injectable()
export class BooksService {
  constructor(
    private readonly filesService: FilesService,
    private readonly translateService: TranslateService,
    private readonly translateStorage: TranslateStorageService,
  ) {}

  public getList(userId: number): BookDto[] {
    return readdirSync(userBooksPath(userId), { withFileTypes: true })
      .filter((dirent) => dirent.isDirectory())
      .filter(({ name }) => existsSync(userBookFolderPath(userId, name, name))) // папка без оригіналу: завантаження обірвалося
      .map((dirent) => this.getItem(userId, dirent.name))
      .sort((a, b) => new Date(b.originalFile.createdAt).getTime() - new Date(a.originalFile.createdAt).getTime());
  }

  public getItem(userId: number, originalFilename: string): BookDto {
    const originalFile = this.filesService.getInfo(userBookFolderPath(userId, originalFilename, originalFilename))!;
    const translatedFile = this.filesService.getInfo(userBookFolderPath(userId, originalFilename, getTranslatedFilename(originalFilename)));
    const markedFile = this.filesService.getInfo(userBookFolderPath(userId, originalFilename, getMarkedFilename(originalFilename)));
    const meta = this.translateStorage.getMeta(userId, originalFilename);

    return {
      name: originalFilename,
      status: this.translateService.getStatus(userId, originalFilename),
      progress: this.translateStorage.getProgress(meta),
      errorMessage: this.translateStorage.getErrorMessage(meta),
      originalFile,
      translatedFile,
      markedFile,
    };
  }

  public deleteItem(userId: number, filename: string): void {
    const path = userBookFolderPath(userId, filename);

    try {
      this.translateService.stopStream(userId, filename); // спершу зупиняємо, щоб переклад не писав у видалену папку
      rmSync(path, { recursive: true, force: true });

      console.log(`Folder "${path}" has been deleted.`);
    } catch (error) {
      console.error(`Error while deleting the folder "${path}": ${error}`);
    }
  }
}
