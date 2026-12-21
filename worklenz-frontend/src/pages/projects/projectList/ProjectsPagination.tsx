import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Page numbers to show: all of them up to 7, otherwise first, last and the ones around the current page. */
export const pageWindow = (page: number, pages: number): (number | 'gap')[] => {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const from = Math.max(2, Math.min(page - 1, pages - 4));
  const to = Math.min(pages - 1, Math.max(page + 1, 5));
  const middle = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return [1, ...(from > 2 ? ['gap' as const] : []), ...middle, ...(to < pages - 1 ? ['gap' as const] : []), pages];
};

interface ProjectsPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  /** "1–20 of 48 projects" */
  summary: (from: number, to: number, total: number) => string;
  onChange: (page: number, pageSize: number) => void;
  labels: { navigation: string; previous: string; next: string; page: (n: number) => string };
}

/** The projects table footer: a count on the left, page numbers on the right. */
export const ProjectsPagination: React.FC<ProjectsPaginationProps> = ({
  page,
  pageSize,
  total,
  summary,
  onChange,
  labels,
}) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(total, current * pageSize);
  const go = (next: number) => {
    if (next >= 1 && next <= pages && next !== current) onChange(next, pageSize);
  };

  return (
    <div className="projects-pagination">
      <span className="projects-pagination__summary">{total > 0 && summary(from, to, total)}</span>
      {pages > 1 && (
        <nav className="projects-pagination__pages" aria-label={labels.navigation}>
          <button type="button" onClick={() => go(current - 1)} disabled={current === 1} aria-label={labels.previous}>
            <ChevronLeft size={15} aria-hidden />
          </button>
          {pageWindow(current, pages).map((item, index) =>
            item === 'gap' ? (
              <span key={`gap-${index}`} className="projects-pagination__gap" aria-hidden>
                …
              </span>
            ) : (
              <button
                type="button"
                key={item}
                className={item === current ? 'is-current' : undefined}
                aria-current={item === current ? 'page' : undefined}
                aria-label={labels.page(item)}
                onClick={() => go(item)}
              >
                {item}
              </button>
            )
          )}
          <button type="button" onClick={() => go(current + 1)} disabled={current === pages} aria-label={labels.next}>
            <ChevronRight size={15} aria-hidden />
          </button>
        </nav>
      )}
    </div>
  );
};
