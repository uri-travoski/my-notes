/**
 * Contents of the downloadable recovery-phrase file. The onboarding screen
 * and the security pane both write it, so the layout lives in one place.
 * Saving stays with the callers: the file decrypts the whole vault, so each
 * one keeps it away from `navigator.share`.
 */

export const PHRASE_FILE_NAME = 'mynotes-recovery-phrase.txt';

/** Collapse whitespace so recovery phrases always copy and export with one space between words. */
export function normalizePhraseLine(phrase: string): string {
  return phrase.trim().split(/\s+/).filter(Boolean).join(' ');
}

/**
 * Exports the recovery phrase as a single space-separated line
 * (`word1 word2 word3 ...`) so users can copy and paste it directly
 * into the sign-in field.
 */
export function buildPhraseFile(
  phrase: string,
  _strings?: { title: string; oneLine: string; footer: string },
): string {
  return `${normalizePhraseLine(phrase)}\n`;
}
