/**
 * Minimal stand-in for react-i18next's `t` in component tests: returns the English default,
 * picks the plural form and fills {{placeholders}}.
 */
export const mockT = (key: string, options: Record<string, unknown> = {}): string => {
  const count = options.count as number | undefined;
  const template =
    (count !== undefined
      ? ((count === 1 ? options.defaultValue_one : options.defaultValue_other) as string | undefined)
      : undefined) ??
    (options.defaultValue as string | undefined) ??
    key;
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''));
};

export const mockUseTranslation = () => ({ t: mockT, i18n: { language: 'en' } });
