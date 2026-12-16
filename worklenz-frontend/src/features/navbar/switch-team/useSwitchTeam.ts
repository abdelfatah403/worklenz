import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { fetchTeams, setActiveTeam } from '@/features/teams/teamSlice';
import { verifyAuthentication } from '@/features/auth/authSlice';
import { setUser } from '@/features/user/userSlice';
import { createAuthService } from '@/services/auth/auth.service';
import { evt_common_switch_team } from '@/shared/worklenz-analytics-events';
import { navigateAfterTeamSwitch } from '@/utils/team-switch-navigation';
import { ITeamGetResponse } from '@/types/teams/team.type';

/** The user's teams and switching between them, for the header button and the phone menu. */
export const useSwitchTeam = () => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const authService = createAuthService(navigate);
  const { getCurrentSession } = useAuthService();
  const session = getCurrentSession();
  const { t } = useTranslation(['navbar', 'common']);
  const { setIdentity, trackMixpanelEvent } = useMixpanelTracking();
  const [searchQuery, setSearchQuery] = useState('');
  const teamsList = useAppSelector(state => state.teamReducer.teamsList);

  const filteredTeams = useMemo(() => {
    const list = teamsList ?? [];
    const query = searchQuery.trim().toLowerCase();
    if (!query) return list;

    return list.filter(team => team.name?.toLowerCase().includes(query));
  }, [teamsList, searchQuery]);

  useEffect(() => {
    dispatch(fetchTeams());
  }, [dispatch]);

  const isActiveTeam = (teamId?: string): boolean => !!teamId && teamId === session?.team_id;

  const getRoleLabel = (team: ITeamGetResponse) => {
    const roleName = team.owner ? 'Owner' : team.role_name;
    switch (roleName?.toLowerCase().trim()) {
      case 'owner':
        return t('ownerRole', { defaultValue: 'Owner' });
      case 'admin':
        return t('adminRole', { defaultValue: 'Admin' });
      case 'team lead':
      case 'teamlead':
        return t('teamLeadRole', { defaultValue: 'Team Lead' });
      case 'member':
        return t('memberRole', { defaultValue: 'Member' });
      default:
        return roleName;
    }
  };

  const handleVerifyAuth = async () => {
    const result = await dispatch(verifyAuthentication()).unwrap();
    if (result.authenticated) {
      dispatch(setUser(result.user));
      authService.setCurrentSession(result.user);
      setIdentity(result.user);
    }
  };

  const switchTeam = async (id?: string) => {
    if (!id) return;

    try {
      trackMixpanelEvent(evt_common_switch_team);

      // Switch team and wait for backend to complete the activation
      await dispatch(setActiveTeam(id)).unwrap();

      // Add a small delay to ensure database transaction is committed
      // and session is properly updated before verifying
      await new Promise(resolve => setTimeout(resolve, 100));

      // Verify authentication to get the updated user session with new team
      await handleVerifyAuth();

      // Shared pages reload in place. Project detail / task short-link pages
      // must leave the old project — reloading them would auto-switch the
      // session back to that project's team via verify-project-access.
      navigateAfterTeamSwitch(location.pathname);
    } catch (error) {
      console.error('Failed to switch team:', error);
      // Optionally show error message to user
    }
  };

  return {
    teamName: session?.team_name,
    teams: teamsList ?? [],
    filteredTeams,
    searchQuery,
    setSearchQuery,
    isActiveTeam,
    getRoleLabel,
    switchTeam,
  };
};
