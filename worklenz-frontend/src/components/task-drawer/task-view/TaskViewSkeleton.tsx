import React from 'react';
import { useTranslation } from 'react-i18next';

const Bar: React.FC<{ w: number | string; h?: number; r?: number; className?: string }> = ({ w, h = 12, r = 6, className }) => (
  <span className={`tv-skel${className ? ` ${className}` : ''}`} style={{ width: w, height: h, borderRadius: r }} />
);

/** Field rows: icon + label on the left, a value of some width on the right. */
const FIELD_WIDTHS = [64, 92, 120, 150, 104];

/**
 * What the task view looks like while a task loads: the row of buttons, the field rows, the tabs
 * and a section with a few lines, in the same places as the real thing, with a soft shimmer.
 */
export const TaskViewSkeleton: React.FC<{ showTabs?: boolean }> = ({ showTabs = true }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  return (
    <div className="tv-skeleton" role="status" aria-busy="true" aria-label={t('taskView.loading', { defaultValue: 'Loading task…' })}>
      <div className="tv-skeleton__quick">
        <Bar w={104} h={32} r={9} />
        <Bar w={78} h={32} r={9} />
        <Bar w={150} h={32} r={9} />
        <Bar w={112} h={32} r={9} />
      </div>

      <div className="tv-skeleton__fields">
        {FIELD_WIDTHS.map((width, index) => (
          <div key={index} className="tv-skeleton__field">
            <span className="tv-skeleton__label">
              <Bar w={15} h={15} r={4} />
              <Bar w={70 + ((index * 17) % 30)} h={11} />
            </span>
            <Bar w={width} h={index === 0 ? 24 : 14} r={index === 0 ? 12 : 6} />
          </div>
        ))}
      </div>

      {showTabs && (
        <div className="tv-skeleton__tabs">
          <Bar w={64} h={12} />
          <Bar w={62} h={12} />
          <Bar w={78} h={12} />
        </div>
      )}

      <div className="tv-skeleton__section">
        <Bar w={96} h={13} />
        <Bar w="92%" h={11} />
        <Bar w="78%" h={11} />
      </div>

      <div className="tv-skeleton__section">
        <Bar w={86} h={13} />
        <div className="tv-skeleton__box">
          {[62, 48, 70].map((width, index) => (
            <div key={index} className="tv-skeleton__row">
              <Bar w={16} h={16} r={8} />
              <Bar w={`${width}%`} h={12} />
              <Bar w={40} h={11} className="tv-skeleton__end" />
              <Bar w={22} h={22} r={11} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
