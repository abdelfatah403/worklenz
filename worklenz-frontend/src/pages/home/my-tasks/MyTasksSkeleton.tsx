import React from 'react';
import { useTranslation } from 'react-i18next';

const Bone: React.FC<{ w: number | string; h?: number; r?: number }> = ({ w, h = 10, r = 5 }) => (
  <span className="home-skel" style={{ width: w, height: h, borderRadius: r }} />
);

/** The day strip while it loads: the same 17 cells, each with a label, a number and a block or two. */
export const TaskStripSkeleton: React.FC = () => {
  const { t } = useTranslation('home');
  return (
    <div
      className="home-panel task-strip my-tasks-skel-strip"
      role="status"
      aria-busy="true"
      aria-label={t('widgets.state.loading', { defaultValue: 'Loading…' })}
    >
      {Array.from({ length: 17 }, (_, index) => (
        <div key={index} className="task-strip__cell">
          <Bone w={26} h={9} />
          <Bone w={18} h={16} r={4} />
          <span className="task-strip__blocks">
            {index % 4 !== 3 && <Bone w="100%" h={13} r={4} />}
            {index % 3 === 0 && <Bone w="100%" h={13} r={4} />}
          </span>
        </div>
      ))}
    </div>
  );
};

const NAME_WIDTHS = ['62%', '48%', '70%', '38%', '56%', '66%', '44%', '58%', '50%', '64%'];

/** The task list while it loads: rows laid out on the list's own columns, so it fits any width. */
export const MyTasksListSkeleton: React.FC<{ rows?: number }> = ({ rows = 10 }) => {
  const { t } = useTranslation('home');
  return (
    <div role="status" aria-busy="true" aria-label={t('widgets.state.loading', { defaultValue: 'Loading…' })}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="home-task my-tasks-skel-row">
          <Bone w={16} h={16} r={8} />
          <div className="home-task__main">
            <Bone w={NAME_WIDTHS[index % NAME_WIDTHS.length]} h={11} />
          </div>
          <span />
          <div className="home-task__project">
            <Bone w={16} h={16} r={4} />
            <Bone w={index % 2 ? 90 : 110} h={10} />
          </div>
          <div className="home-task__people">
            <Bone w={22} h={22} r={11} />
          </div>
          <div className="home-task__reporters" />
          <div className="home-task__status">
            <Bone w={index % 3 ? 70 : 58} h={10} />
          </div>
          <div className="home-task__priority">
            <Bone w={12} h={12} r={3} />
            <Bone w={46} h={10} />
          </div>
          <div className="home-task__deadline">
            <Bone w={index % 2 ? 60 : 74} h={10} />
          </div>
        </div>
      ))}
    </div>
  );
};
