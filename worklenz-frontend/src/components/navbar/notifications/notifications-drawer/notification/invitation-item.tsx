import { teamsApiService } from '@/api/teams/teams.api.service';
import { verifyAuthentication } from '@/features/auth/authSlice';
import { setActiveTeam } from '@/features/teams/teamSlice';
import { setUser } from '@/features/user/userSlice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { createAuthService } from '@/services/auth/auth.service';
import { ITeamInvitationViewModel } from '@/types/notifications/notifications.types';
import { IAcceptTeamInvite } from '@/types/teams/team.type';
import logger from '@/utils/errorLogger';
import { TFunction } from 'i18next';
import { Trans } from 'react-i18next';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, UserAddOutlined, theme } from '@/shared/antd-imports';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';

interface InvitationItemProps {
  item: ITeamInvitationViewModel;
  isUnreadNotifications: boolean;
  t: TFunction;
}

const InvitationItem: React.FC<InvitationItemProps> = ({ item, isUnreadNotifications, t }) => {
  const [accepting, setAccepting] = useState(false);
  const [joining, setJoining] = useState(false);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const { token } = theme.useToken();

  const authService = createAuthService(navigate);

  const inProgress = () => accepting || joining;

  const acceptInvite = async (showAlert?: boolean) => {
    if (!item.team_member_id) return;

    try {
      setAccepting(true);
      const body: IAcceptTeamInvite = {
        team_member_id: item.team_member_id,
        show_alert: showAlert,
      };
      const res = await teamsApiService.acceptInvitation(body);
      setAccepting(false);
      if (res.done && res.body.id) {
        return res.body;
      }
    } catch (error) {
      logger.error('Error accepting invitation', error);
    }
    return null;
  };

  const handleVerifyAuth = async () => {
    const result = await dispatch(verifyAuthentication()).unwrap();
    if (result.authenticated) {
      dispatch(setUser(result.user));
      authService.setCurrentSession(result.user);
    }
  };

  const acceptAndJoin = async () => {
    try {
      const res = await acceptInvite(true);
      if (res && res.id) {
        setJoining(true);
        
        // Switch team and wait for backend to complete
        await dispatch(setActiveTeam(res.id)).unwrap();
        
        // Add delay to ensure database transaction is committed
        await new Promise(resolve => setTimeout(resolve, 100));
        
        // Verify authentication with updated session
        await handleVerifyAuth();
        window.location.reload();
        setJoining(false);
      }
    } catch (error) {
      logger.error('Error accepting and joining invitation', error);
    } finally {
      setAccepting(false);
      setJoining(false);
    }
  };

  return (
    <div className="wl-notif-row wl-notif-row--unread wl-notif-invite">
      <div className="wl-notif-row__avatar">
        <SingleAvatar name={item.team_name} size={36} marginRight={0} />
        <span
          className="wl-notif-row__badge"
          style={{ background: token.colorPrimary, borderColor: token.colorBgElevated }}
        >
          <UserAddOutlined />
        </span>
      </div>
      <div className="wl-notif-row__body">
        <div className="wl-notif-row__message" style={{ color: token.colorText }}>
          <Trans
            i18nKey="notificationsDrawer.invitationMessage"
            t={t}
            values={{ teamName: item.team_name }}
            components={{ 1: <b /> }}
            defaults="You have been invited to work with <b>{{teamName}}</b>."
          />
        </div>
        {isUnreadNotifications && (
          <div className="wl-notif-invite__actions">
            <Button
              size="small"
              onClick={() => acceptInvite(true)}
              loading={accepting || !!item.accepting}
              disabled={inProgress()}
            >
              {t('notificationsDrawer.accept', { defaultValue: 'Accept' })}
            </Button>
            <Button
              size="small"
              type="primary"
              onClick={() => acceptAndJoin()}
              loading={joining || !!item.joining}
              disabled={inProgress()}
            >
              {t('notificationsDrawer.acceptAndJoin', { defaultValue: 'Accept & Join' })}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};

export default InvitationItem;
