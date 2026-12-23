import { join, resolve } from 'node:path';

import { joinInside, userBookFolderPath, userBooksPath } from './files.utils';

const ERROR = 'Некоректна назва файлу';

describe('joinInside', () => {
  const base = resolve('/data/storage');

  it('should build a path inside the base folder', () => {
    expect(joinInside(base, 'books', 'a.txt')).toBe(join(base, 'books', 'a.txt'));
  });

  it('should allow ".." while the path stays inside', () => {
    expect(joinInside(base, 'books', '..', 'a.txt')).toBe(join(base, 'a.txt'));
  });

  it.each([
    ['parent folder', ['..']],
    ['deep escape', ['books', '..', '..', 'secret']],
    ['absolute path', [resolve('/etc/passwd')]],
    ['neighbour with the same beginning', ['..', 'storage-old']],
    ['base folder itself', ['.']],
    ['nothing', []],
  ])('should reject %s', (_, parts) => {
    expect(() => joinInside(base, ...parts)).toThrow(ERROR);
  });
});

describe('userBookFolderPath', () => {
  it.each(['book.txt', 'Книга.txt', 'a..b.txt', '...txt', 'with space.txt'])('should accept "%s"', (name) => {
    expect(userBookFolderPath(1, name, 'meta.json')).toBe(join(userBooksPath(1), name, 'meta.json'));
  });

  it.each(['', '.', '..', '../user-2', '..\\user-2', '/etc'])('should reject "%s"', (name) => {
    expect(() => userBookFolderPath(1, name)).toThrow(ERROR);
  });

  it('should not let a file path leave the folder of its book', () => {
    expect(() => userBookFolderPath(1, 'book.txt', '..', 'other.txt', 'meta.json')).toThrow(ERROR);
  });
});
