import { BadRequestException } from '@nestjs/common';
import { parse, join, resolve, sep } from 'path';

export function storagePath(...parts: string[]): string {
  return join(process.cwd(), 'storage', ...parts);
}

export function booksPath(...parts: string[]): string {
  return storagePath('books', ...parts);
}

export function userBooksPath(userId: number, ...parts: string[]): string {
  return booksPath(`user-${userId}`, ...parts);
}

/**
 * Будує шлях усередині base і кидає помилку, якщо він веде назовні.
 * Перевіряємо готовий шлях, а не текст: неважливо, яким саме трюком з нього намагалися вийти.
 */
export function joinInside(base: string, ...parts: string[]): string {
  const root = resolve(base);
  const target = resolve(root, ...parts);

  // sep наприкінці обов'язковий: без нього "/storage-old" вважалося б частиною "/storage"
  if (!target.startsWith(root + sep)) {
    throw new BadRequestException('Некоректна назва файлу');
  }

  return target;
}

export function userBookFolderPath(userId: number, filename: string, ...parts: string[]): string {
  // Назва приходить із запиту, тож "../../щось" вивело б за межі папки користувача
  if (['', '.', '..'].includes(filename) || /[\\/]/.test(filename)) {
    throw new BadRequestException('Некоректна назва файлу');
  }

  const bookFolder = joinInside(userBooksPath(userId), filename);

  return parts.length ? joinInside(bookFolder, ...parts) : bookFolder;
}

export function getTranslatedFilename(filename: string): string {
  const fileInfo = parse(filename);

  return `${fileInfo.name}.ua${fileInfo.ext}`;
}

export function getMarkedFilename(filename: string): string {
  const fileInfo = parse(filename);

  return `${fileInfo.name}.ua.marked${fileInfo.ext}`;
}

export function getFilenameByVariant(filename: string, variant: 'original' | 'translated' | 'marked'): string {
  switch (variant) {
    case 'original':
      return filename;
    case 'translated':
      return getTranslatedFilename(filename);
    case 'marked':
      return getMarkedFilename(filename);
  }
}
