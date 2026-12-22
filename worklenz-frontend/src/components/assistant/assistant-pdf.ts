/**
 * Saves one answer of the Worklenz Assistant as a PDF: the headline, key numbers, charts, tables and notes,
 * drawn as they look on screen (html2canvas keeps Arabic text and the chart canvases), cut into A4 pages
 * between rows and blocks so no line or table row is split.
 */

const PAGE = { w: 595.28, h: 841.89, margin: 28 };

/** Bottom edges (in px from the top of the answer) where a page may end: after a row, paragraph, item or block. */
export const breakPoints = (root: HTMLElement): number[] => {
  const top = root.getBoundingClientRect().top;
  const ys = new Set<number>();
  root
    .querySelectorAll('tr, p, li, h1, h2, h3, h4, figure, .assistant-kpis, .assistant-table, pre, blockquote, hr')
    .forEach(node => {
      const r = (node as HTMLElement).getBoundingClientRect();
      if (r.height > 0) ys.add(Math.round(r.bottom - top));
    });
  return [...ys].sort((a, b) => a - b);
};

/** Where each page ends, in px of the answer: the last break point that fits, or a hard cut when none does. */
export const pageCuts = (total: number, pageHeight: number, points: number[]): number[] => {
  const cuts: number[] = [];
  let start = 0;
  while (total - start > pageHeight) {
    const limit = start + pageHeight;
    const fit = points.filter(y => y > start + pageHeight * 0.4 && y <= limit);
    const cut = fit.length ? fit[fit.length - 1] : limit;
    cuts.push(cut);
    start = cut;
  }
  cuts.push(total);
  return cuts;
};

export const pdfFileName = (when = new Date()) => `worklenz-report-${when.toISOString().slice(0, 10)}.pdf`;

export async function answerToPdf(answer: HTMLElement, fileName = pdfFileName()) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const style = getComputedStyle(answer);
  const bg = style.getPropertyValue('--ac-panel').trim() || style.backgroundColor || '#ffffff';
  const scale = 2;
  const points = breakPoints(answer);
  const canvas = await html2canvas(answer, {
    scale,
    backgroundColor: bg,
    useCORS: true,
    logging: false,
    onclone: (_doc, node) => {
      // the copy and download buttons are not part of the report; wide tables print in full
      node.querySelectorAll('.assistant-chat__answer-tools, .assistant-table__download').forEach(n => n.remove());
      node.querySelectorAll<HTMLElement>('.assistant-table__scroll').forEach(n => (n.style.overflow = 'visible'));
      node.style.maxWidth = 'none';
    },
  });
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const width = PAGE.w - PAGE.margin * 2;
  const ptPerPx = width / canvas.width;
  const pageHeightPx = Math.floor((PAGE.h - PAGE.margin * 2) / ptPerPx / scale);
  const cuts = pageCuts(Math.ceil(canvas.height / scale), pageHeightPx, points);
  let start = 0;
  cuts.forEach((end, index) => {
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = Math.max(1, Math.round((end - start) * scale));
    const ctx = slice.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, slice.width, slice.height);
    ctx.drawImage(canvas, 0, Math.round(start * scale), canvas.width, slice.height, 0, 0, canvas.width, slice.height);
    if (index > 0) pdf.addPage();
    pdf.setFillColor(bg);
    pdf.rect(0, 0, PAGE.w, PAGE.h, 'F');
    pdf.addImage(slice.toDataURL('image/png'), 'PNG', PAGE.margin, PAGE.margin, width, slice.height * ptPerPx);
    start = end;
  });
  pdf.save(fileName);
}
