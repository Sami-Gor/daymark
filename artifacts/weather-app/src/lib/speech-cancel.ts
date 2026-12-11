import { normalizeTranscript } from './weather-intents';

/*
 * Spoken cancellation.
 *
 * The microphone is deliberately closed while Daymark narrates (otherwise it
 * transcribes its own reply), so a spoken "Stop" is captured by the *next*
 * listening session — the same one the user starts to interrupt playback.
 * `ask()` already stops narration when that session opens; this module makes
 * sure the word itself is treated as a control, not as an unknown weather
 * question ("I can help with today's weather, rain, …").
 *
 * Only a whole utterance that is nothing but a cancellation phrase counts, so
 * "will it rain tomorrow, stop if so" is still a weather question.
 */
const CANCELLATION_PHRASES = new Set([
  // English
  'stop',
  'stop it',
  'stop now',
  'stop please',
  'cancel',
  'cancel it',
  'never mind',
  'nevermind',
  'be quiet',
  'quiet',
  'silence',
  'shut up',
  // French
  'arrete',
  'arrete toi',
  'arretes',
  'stop sil te plait',
  'sil te plait arrete',
  'tais toi',
  'silence',
  // Spanish
  'para',
  'detente',
  'deten',
  'cancela',
  'cancela eso',
  'silencio',
  'callate',
]);

export function isCancellationCommand(transcript: string | null | undefined): boolean {
  if (!transcript) return false;
  const normalized = normalizeTranscript(transcript);
  if (!normalized) return false;
  return CANCELLATION_PHRASES.has(normalized);
}
