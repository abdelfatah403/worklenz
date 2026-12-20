/**
 * Structured parts the assistant may put in an answer, as fenced blocks whose content is JSON:
 * ```brief``` (Home: the summary of the day), ```kpis``` and ```chart``` (Reports).
 * Anything that does not parse is shown as ordinary text, so a malformed block never breaks the chat.
 */

export interface IBriefItem {
  title: string;
  project?: string;
  due?: string;
  detail?: string;
  url?: string;
}

export interface IBrief {
  overdue: IBriefItem[];
  today: IBriefItem[];
  waiting: IBriefItem[];
  note?: string;
}

export interface IKpi {
  label: string;
  value: string;
  note?: string;
}

export type ChartKind = 'bar' | 'line' | 'pie';

export interface IChartSpec {
  type: ChartKind;
  title?: string;
  labels: string[];
  series: Array<{ name: string; values: number[] }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max = 300): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : typeof value === 'number' ? String(value) : undefined;
/** Only web links are kept (never javascript: or similar). */
const safeUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/** JSON as the model writes it: strict first, then forgiving the slips it makes (a comma before a closing bracket,
 * a line break inside a string, “curly” quotes around keys, a stray word before the opening brace). */
const parse = (source: string): unknown => {
  const attempts = [
    source,
    source
      .slice(Math.max(0, Math.min(...['{', '['].map(c => source.indexOf(c)).filter(i => i >= 0))))
      .replace(/[\u201C\u201D](\s*:)/g, '"$1')
      .replace(/([{,]\s*)[\u201C\u201D]/g, '$1"')
      .replace(/\r?\n/g, ' ')
      .replace(/,\s*([}\]])/g, '$1'),
  ];
  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch {
      // try the next, more forgiving form
    }
  }
  return null;
};

/** Whether a block that is not marked ```brief``` is still the day summary (```json``` or no language). */
export function looksLikeBrief(source: string): boolean {
  const value = parse(source);
  return isRecord(value) && ['overdue', 'today', 'waiting'].some(key => Array.isArray(value[key]));
}

const briefItems = (value: unknown): IBriefItem[] =>
  (Array.isArray(value) ? value : [])
    .filter(isRecord)
    .map(item => ({
      title: text(item.title) ?? '',
      project: text(item.project, 120),
      due: text(item.due, 60),
      detail: text(item.detail),
      url: safeUrl(item.url),
    }))
    .filter(item => item.title)
    .slice(0, 30);

export function readBrief(source: string): IBrief | null {
  const value = parse(source);
  if (!isRecord(value)) return null;
  return {
    overdue: briefItems(value.overdue),
    today: briefItems(value.today),
    waiting: briefItems(value.waiting),
    note: text(value.note, 600),
  };
}

export function readKpis(source: string): IKpi[] | null {
  const value = parse(source);
  if (!Array.isArray(value)) return null;
  const kpis = value
    .filter(isRecord)
    .map(item => ({ label: text(item.label, 80) ?? '', value: text(item.value, 40) ?? '', note: text(item.note, 120) }))
    .filter(item => item.label && item.value)
    .slice(0, 6);
  return kpis.length ? kpis : null;
}

export function readChart(source: string): IChartSpec | null {
  const value = parse(source);
  if (!isRecord(value)) return null;
  const type = value.type === 'line' || value.type === 'pie' ? value.type : value.type === 'bar' ? 'bar' : null;
  const labels = Array.isArray(value.labels) ? value.labels.map(label => text(label, 60) ?? '').slice(0, 40) : [];
  const series = (Array.isArray(value.series) ? value.series : [])
    .filter(isRecord)
    .map(item => ({
      name: text(item.name, 60) ?? '',
      values: (Array.isArray(item.values) ? item.values : []).map(Number).slice(0, labels.length),
    }))
    .filter(item => item.values.length === labels.length && item.values.every(Number.isFinite))
    .slice(0, type === 'pie' ? 1 : 5);
  if (!type || !labels.length || !series.length) return null;
  return { type, title: text(value.title, 120), labels, series };
}

/** A table of the answer as CSV, with a byte-order mark so Excel opens Arabic text correctly. */
export function tableToCsv(table: HTMLTableElement): string {
  const rows = [...table.querySelectorAll('tr')].map(row =>
    [...row.querySelectorAll('th, td')]
      .map(cell => `"${(cell.textContent ?? '').trim().replace(/"/g, '""')}"`)
      .join(',')
  );
  return `\ufeff${rows.join('\r\n')}`;
}
