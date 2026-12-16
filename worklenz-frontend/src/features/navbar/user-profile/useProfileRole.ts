import { useTranslation } from 'react-i18next';
import { selectCurrentProject } from '@/app/selectors';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { RoleName } from '@/types/roles/role.types';
import { isSessionGuest } from '@/utils/guest-session';
import { getRole } from '@/utils/session-helper';

// Record<RoleName, string> ensures this stays in sync with the role set;
// TypeScript errors if a role is added without a matching translation key here.
const ROLE_TRANSLATION_KEY: Record<RoleName, string> = {
  Owner: 'ownerRole',
  Admin: 'adminRole',
  'Team Lead': 'teamLeadRole',
  Member: 'memberRole',
};

/** The signed-in user's role in the current team, translated. */
export const useProfileRole = (): string => {
  const { t } = useTranslation('navbar');
  const user = useAppSelector(state => state.userReducer);
  const currentProject = useAppSelector(selectCurrentProject);
  const authSession = useAuthService().getCurrentSession();
  const role = getRole();

  // Prefer localStorage session (full auth payload) over userReducer, which
  // historically omitted is_guest and caused guests to display as Member.
  if (
    isSessionGuest(authSession) ||
    isSessionGuest(user) ||
    Boolean(currentProject?.project?.is_guest)
  ) {
    return t('guestRole', { defaultValue: 'Guest' });
  }
  if (role === 'Unknown') return role;
  const key = ROLE_TRANSLATION_KEY[role];
  return t(key, { defaultValue: key });
};
