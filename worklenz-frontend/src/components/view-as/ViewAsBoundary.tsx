import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Flex, message, Result, theme, Typography } from '@/shared/antd-imports';
import { EyeOutlined, LogoutOutlined } from '@/shared/antd-imports';
import { getUserSession } from '@/utils/session-helper';
import {
  exitViewAs,
  getViewAsInfo,
  isPathAvailableInViewAs,
  isProjectViewPath,
  recoverFromEndedViewAs,
  VIEW_AS_EVENTS,
} from '@/utils/view-as';
import { IViewAsSessionInfo } from '@/types/admin-center/access-overview.types';
import logger from '@/utils/errorLogger';

/**
 * Wraps the authenticated app. While an Owner/Admin is viewing as a member ("View as"), shows the
 * sticky read-only banner with an Exit button, keeps the user on the pages View as covers, and
 * reacts to the server's View as errors. Renders its children untouched otherwise.
 */
export const ViewAsBoundary: React.FC<ViewAsBoundaryProps> = ({ children }) => {
  const viewAs = getViewAsInfo(getUserSession());
  if (!viewAs) return <>{children}</>;
  return <ActiveViewAs viewAs={viewAs}>{children}</ActiveViewAs>;
};

const ActiveViewAs: React.FC<ActiveViewAsProps> = ({ viewAs, children }) => {
  const { t } = useTranslation('view-as');
  const location = useLocation();
  const [isExiting, setIsExiting] = useState(false);

  const handleExit = useCallback(async () => {
    setIsExiting(true);
    try {
      await exitViewAs();
    } catch (error) {
      logger.error('Failed to exit View as', error);
      setIsExiting(false);
    }
  }, []);

  useEffect(() => {
    const onReadOnly = () => {
      void message.warning(
        t('readOnlyNotice', { defaultValue: 'Read-only while viewing as another user. Changes are not saved.' })
      );
    };
    const onEnded = () => {
      void message.info(t('endedNotice', { defaultValue: 'View as has ended.' }));
      void recoverFromEndedViewAs();
    };
    window.addEventListener(VIEW_AS_EVENTS.READ_ONLY, onReadOnly);
    window.addEventListener(VIEW_AS_EVENTS.ENDED, onEnded);
    return () => {
      window.removeEventListener(VIEW_AS_EVENTS.READ_ONLY, onReadOnly);
      window.removeEventListener(VIEW_AS_EVENTS.ENDED, onEnded);
    };
  }, [t]);

  const isAvailable = isPathAvailableInViewAs(location.pathname, location.search);

  return (
    <>
      <ViewAsBanner viewAs={viewAs} isExiting={isExiting} onExit={handleExit} />
      {isAvailable ? (
        children
      ) : (
        <NotAvailableNotice pathname={location.pathname} isExiting={isExiting} onExit={handleExit} />
      )}
    </>
  );
};

export const ViewAsBanner: React.FC<ViewAsBannerProps> = ({ viewAs, isExiting, onExit }) => {
  const { t } = useTranslation('view-as');
  const { token } = theme.useToken();
  const name = viewAs.target_name || t('unknownMember', { defaultValue: 'this member' });

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="view-as-banner"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 1100,
        background: token.colorWarningBg,
        borderBottom: `1px solid ${token.colorWarningBorder}`,
        color: token.colorText,
        padding: '6px 16px',
      }}
    >
      <Flex align="center" justify="center" gap={12} wrap="wrap">
        <EyeOutlined style={{ color: token.colorWarning }} aria-hidden />
        <Typography.Text strong>
          {t('bannerTitle', { defaultValue: 'Viewing as {{name}} — read only', name })}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('bannerHint', { defaultValue: 'You see Worklenz exactly as this person does. Nothing can be changed.' })}
        </Typography.Text>
        <Button size="small" icon={<LogoutOutlined />} loading={isExiting} onClick={onExit}>
          {t('exit', { defaultValue: 'Exit' })}
        </Button>
      </Flex>
    </div>
  );
};

const NotAvailableNotice: React.FC<NotAvailableNoticeProps> = ({ pathname, isExiting, onExit }) => {
  const { t } = useTranslation('view-as');
  return (
    <Result
      status="info"
      title={t('notAvailableTitle', { defaultValue: 'Not available in View as' })}
      subTitle={t('notAvailableDescription', {
        defaultValue:
          'View as covers Home, the Projects list and each project’s task List and Board (with task details).',
      })}
      extra={
        <Flex gap={8} justify="center" wrap="wrap">
          {isProjectViewPath(pathname) && (
            <Link to={`${pathname}?tab=tasks-list`}>
              <Button type="primary">{t('openTaskList', { defaultValue: 'Open the task list' })}</Button>
            </Link>
          )}
          <Link to="/worklenz/projects/all-projects">
            <Button>{t('goToProjects', { defaultValue: 'Go to Projects' })}</Button>
          </Link>
          <Button icon={<LogoutOutlined />} loading={isExiting} onClick={onExit}>
            {t('exitViewAs', { defaultValue: 'Exit View as' })}
          </Button>
        </Flex>
      }
    />
  );
};

interface ViewAsBoundaryProps {
  children: React.ReactNode;
}

interface ActiveViewAsProps {
  viewAs: IViewAsSessionInfo;
  children: React.ReactNode;
}

interface ViewAsBannerProps {
  viewAs: IViewAsSessionInfo;
  isExiting: boolean;
  onExit: () => void;
}

interface NotAvailableNoticeProps {
  pathname: string;
  isExiting: boolean;
  onExit: () => void;
}
