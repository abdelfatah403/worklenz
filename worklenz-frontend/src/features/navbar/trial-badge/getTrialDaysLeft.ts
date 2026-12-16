import { ISUBSCRIPTION_TYPE } from '@/shared/constants';
import type { ILocalSession } from '@/types/auth/local-session.types';

/** Whole days left in the trial, 0 on its last day; null when not on a running trial. */
export const getTrialDaysLeft = (session: ILocalSession | null): number | null => {
  if (session?.subscription_type !== ISUBSCRIPTION_TYPE.TRIAL) return null;

  const expireDate = session.valid_till_date || session.trial_expire_date;
  if (!expireDate) return null;

  const days = Math.ceil((new Date(expireDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  return days < 0 ? null : Math.max(days, 0); // ceil gives -0 on the last day
};
