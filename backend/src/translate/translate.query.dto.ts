import { IsString } from 'class-validator';

export class TranslateQueryDto {
  @IsString()
  filename!: string;
}
