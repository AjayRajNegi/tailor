import { z } from "zod";

export const LetterParagraphSchema = z.object({
  text: z.string().min(1),
  sourceFactIds: z.array(z.string().min(1)).min(1),
});

export const LetterSchema = z.object({
  paragraphs: z.array(LetterParagraphSchema).length(3),
  wordCount: z.number().int().min(200).max(300),
});

export const LetterApprovalSchema = z.object({
  paragraphs: z.array(LetterParagraphSchema).length(3),
  wordCount: z.number().int().min(200).max(300),
  salutation: z.string().min(1),
  signature: z.string().min(1),
});

export type Letter = z.infer<typeof LetterSchema>;
export type LetterParagraph = z.infer<typeof LetterParagraphSchema>;
export type LetterApproval = z.infer<typeof LetterApprovalSchema>;
