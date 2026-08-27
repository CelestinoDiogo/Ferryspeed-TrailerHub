export const shouldSkipTranslation = (sourceLanguage: string, targetLanguage: string) => {
  const source = sourceLanguage.trim().toLowerCase();
  const target = targetLanguage.trim().toLowerCase();
  return Boolean(source && target && source === target);
};
