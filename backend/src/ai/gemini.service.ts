import { Injectable } from '@nestjs/common';
import { concatMap, delay, from, map, Observable, catchError, of } from 'rxjs';
import { FinishReason, GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } from '@google/generative-ai';

import { GoogleTranslateService } from './google-translate.service';

import { BookChunk } from '../types/translate.types';

import { getErrorMessage } from 'src/utils/error.utils';
import { splitTextIntoBigChunks } from 'src/utils/text.utils';

export type TranslateBookResult = Result<{ translation: string; updatedContext: string }, { errorMessage: string }>;

@Injectable()
export class GeminiService {
  private genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  private model = this.genAI.getGenerativeModel({
    model: 'gemini-2.5-flash-lite',
    safetySettings: [
      { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
    ],
    systemInstruction: `You are a professional book translator (English to Ukrainian).
      Strictly follow these rules:
      
      1. CONSISTENCY: Maintain 100% consistency in gender, names, and tone (formal/informal). 
         Use the JSON CONTEXT STORE as the absolute truth for character identities.
      2. TAGGING: Wrap all direct speech in <v n="name" m="mood">...</v> tags. 
         - Never translate the 'n' attribute value.
         - 'n' MUST be the English Name identifier from the Context Store
         - 'm' is the mood/style of speech (neutral, angry, sad, excited, whisper, shouting, terrified, sarcastic).
      3. OUTPUT FORMAT: Response MUST consist of:
         [T] 
         (translated text with <v> tags)
         [C] 
         (updated JSON CONTEXT STORE)
      4. JSON STRUCTURE: 
         - "characters": array of { 
             "name": "English Name (Permanent ID)", 
             "uk_name": "Сталий український переклад", 
             "gender": "m/f", 
             "trait": "voice description" 
           }
         - "plot_points": array of strings (last 10 events)
         - "terminology": object { "original": "translation" }
      5. NO CHAT: Only provide the [T] and [C] blocks. No notes or warnings.`,
  });

  constructor(private readonly googleTranslateService: GoogleTranslateService) {}

  translateLargeBook(chunks: BookChunk[], initialContext?: string | null): Observable<{ result: TranslateBookResult; chunkIndex: number }> {
    let contextStore = initialContext || 'Initial start. No characters known yet.';

    return from(chunks).pipe(
      concatMap(({ index, text }) =>
        from(this.handleSafetyAndTranslate(text, contextStore)).pipe(
          delay(1500),
          map(({ translation, updatedContext }) => {
            contextStore = updatedContext;

            return {
              chunkIndex: index,
              result: [{ translation, updatedContext }, null] satisfies TranslateBookResult,
            };
          }),
          catchError((err: unknown) => {
            console.error(`Error in chunk ${index + 1}:`, err);

            const errorMessage = `Помилка у фрагменті ${index + 1}: ${getErrorMessage(err)}`;

            return of({
              chunkIndex: index,
              result: [null, { errorMessage }] satisfies TranslateBookResult,
            });
          }),
        ),
      ),
    );
  }

  private async handleSafetyAndTranslate(chunk: string, context: string): Promise<{ translation: string; updatedContext: string }> {
    try {
      return await this.translate(chunk, context);
    } catch (err: unknown) {
      if (!this.isSafetyBlock(err)) {
        throw err;
      }

      console.warn(`[Safety] Chunk was blocked. Splitting into smaller pieces and retrying...`);

      // Спроба 2: Дробимо на менші шматочки (наприклад, по 4000 символів)
      const subChunks = splitTextIntoBigChunks(chunk, 4000);

      let fullTranslation = '';
      let currentContext = context;

      for (const sub of subChunks) {
        try {
          const res = await this.translate(sub, currentContext);
          fullTranslation += res.translation + '\n\n';
          currentContext = res.updatedContext;
        } catch {
          console.error(`[Safety Fallback] Sub-chunk blocked again. Using Google Translate.`);

          const googleRes = await this.googleTranslateService.translate(sub);
          fullTranslation += googleRes + '\n\n';
        }
      }

      return { translation: fullTranslation.trim(), updatedContext: currentContext };
    }
  }

  private async translate(text: string, context: string): Promise<{ translation: string; updatedContext: string }> {
    const promt = `
      CONTEXT STORE: ${context}

      TASK:
      Translate the following TEXT to Ukrainian using the rules from your instructions. 
      Update the CONTEXT STORE JSON with any new characters, plot points, or specific terminology found in this chunk.

      TEXT: ${text}
    `;

    const result = await this.model.generateContent({
      contents: [{ role: 'user', parts: [{ text: promt }] }],
      generationConfig: { maxOutputTokens: 16384, temperature: 0.2, responseMimeType: 'text/plain' },
    });

    const response = result.response.text();
    const parts = response.split('[C]');

    const translation = parts[0].replace('[T]', '').trim();
    const updatedContext = parts[1]?.trim() || context;

    // STOP означає, що модель договорила до кінця. Про інші причини SDK здебільшого мовчить і віддає обрізаний текст
    const finishReason = result.response.candidates?.[0]?.finishReason;

    if (finishReason === FinishReason.MAX_TOKENS && parts.length > 1) {
      return { translation, updatedContext: context }; // текст уже повний, обірвалася лише пам'ять: лишаємо попередню
    }

    if (!translation || (finishReason && finishReason !== FinishReason.STOP)) {
      throw new Error(`Gemini повернув неповну відповідь (${finishReason ?? 'порожньо'})`);
    }

    return { translation, updatedContext };
  }

  private isSafetyBlock(err: unknown): err is { message: string } {
    return !!err && typeof err === 'object' && 'message' in err && typeof err.message === 'string';
  }
}
