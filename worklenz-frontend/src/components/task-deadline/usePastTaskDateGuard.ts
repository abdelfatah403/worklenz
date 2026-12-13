import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { message } from '@/shared/antd-imports';
import { isNewPastTaskDate, TaskDateInput } from '@/utils/task-date-rules';

/**
 * Guard for task date pickers. `rejectPastDate(next, current)` returns TRUE (and tells the person why)
 * when `next` would set a NEW date before today; keeping the date a task already has and clearing it
 * are allowed. The pickers also disable past days, so this only catches typed dates and shortcuts.
 */
export const usePastTaskDateGuard = () => {
  const { t } = useTranslation('task-list-table');

  const notifyPastDate = useCallback(() => {
    message.error({
      key: 'task-date-in-past',
      content: t('pastDateNotAllowed', { defaultValue: "You can't set a date in the past" }),
    });
  }, [t]);

  const rejectPastDate = useCallback(
    (next: TaskDateInput, current?: TaskDateInput): boolean => {
      if (!isNewPastTaskDate(next, current)) return false;
      notifyPastDate();
      return true;
    },
    [notifyPastDate]
  );

  return { rejectPastDate, notifyPastDate };
};
