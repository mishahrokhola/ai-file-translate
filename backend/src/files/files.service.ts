import { basename } from 'node:path';
import { statSync, existsSync } from 'fs';
import { Injectable } from '@nestjs/common';
import { FileInfoDto } from './file-info.dto';

@Injectable()
export class FilesService {
  public getInfo(filePath: string): FileInfoDto | null {
    if (!existsSync(filePath)) {
      return null;
    }

    const stats = statSync(filePath);

    return { filename: basename(filePath), size: stats.size, createdAt: stats.mtime.toISOString() };
  }
}
