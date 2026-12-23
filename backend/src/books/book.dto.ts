import { ApiProperty } from '@nestjs/swagger';
import { FileInfoDto } from '../files/file-info.dto';
import { BOOK_STATUSES, type BookStatus } from '../types/translate.types';

export class BookDto {
  @ApiProperty({ description: 'Статус файлу', enum: BOOK_STATUSES })
  status!: BookStatus;

  @ApiProperty({ description: 'Прогрес перекладу' })
  progress!: number;

  @ApiProperty({ type: String, nullable: true, description: 'Заповнено, якщо частину фрагментів не перекладено' })
  errorMessage!: string | null;

  @ApiProperty({ description: 'Назва завантаженого файлу' })
  name!: string;

  @ApiProperty({ description: 'Інформація завантаженого файлу', type: FileInfoDto })
  originalFile!: FileInfoDto;

  @ApiProperty({ description: 'Інформація перекладеного файлу', type: FileInfoDto, required: false })
  translatedFile: FileInfoDto | null;

  @ApiProperty({ description: 'Інформація тегованого файлу', type: FileInfoDto, required: false })
  markedFile: FileInfoDto | null;
}
