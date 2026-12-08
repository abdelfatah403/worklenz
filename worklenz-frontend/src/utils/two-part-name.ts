// Words that are only the start of a name ("Abd El Rahman", "Abu Bakr", "عبد الله").
const LEADING_WORDS = new Set(['abd', 'abdel', 'abdul', 'abu', 'abo', 'abou', 'el', 'al', 'عبد', 'أبو', 'ابو']);

// Endings that belong to the name before them ("Nour El Din", "Menna Allah", "نور الدين").
const TRAILING_NAMES = new Set([
  'el din',
  'el deen',
  'al din',
  'al deen',
  'el-din',
  'eldin',
  'eldeen',
  'allah',
  'الدين',
  'الله',
]);

/**
 * The first two names of a person, for places where the full name is too long:
 * "Ahmed Mohamed Ali Hassan" → "Ahmed Mohamed".
 *
 * Compound names count as one name, so "Abd El Rahman Alaa Omar" gives
 * "Abd El Rahman Alaa" and "منة الله محمد حسن" gives "منة الله محمد". The
 * compound forms are a short list of common ones, not every possible name.
 */
export const toTwoPartName = (fullName?: string | null): string => {
  const words = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const names: string[] = [];
  let pending: string[] = [];

  for (const word of words) {
    pending.push(word);
    if (LEADING_WORDS.has(word.toLowerCase())) continue;
    const name = pending.join(' ');
    pending = [];
    if (TRAILING_NAMES.has(name.toLowerCase()) && names.length) {
      names[names.length - 1] += ` ${name}`;
    } else {
      names.push(name);
    }
  }
  if (pending.length) names.push(pending.join(' '));

  return names.slice(0, 2).join(' ');
};
