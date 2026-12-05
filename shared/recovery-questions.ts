export const recoveryQuestions = {
  memorable_phrase: 'What private phrase did you choose for this account?',
  invented_place: 'What invented place name did you choose?',
  random_words: 'What random word pair did you choose?',
} as const;

export function validRecoveryQuestion(value: unknown): value is keyof typeof recoveryQuestions {
  return typeof value === 'string' && Object.hasOwn(recoveryQuestions, value);
}
