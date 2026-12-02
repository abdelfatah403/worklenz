import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Avatar,
  Button,
  Card,
  Flex,
  Space,
  Spin,
  Tag,
  Typography,
  ArrowLeftOutlined,
  ClockCircleOutlined,
  CrownOutlined,
  ReloadOutlined,
  UserOutlined,
  theme,
} from '@/shared/antd-imports';
import { IMeetingSummary } from '@/types/meetings/meetings.types';
import { useMeetingCountdown } from './meetingTimeUtils';

interface WaitingApprovalCardProps {
  meeting: IMeetingSummary;
  isRequesting: boolean;
  isCancelling: boolean;
  onBack: () => void;
  onCancelRequest: () => void;
  onRequestAgain: () => void;
}

export const WaitingApprovalCard: React.FC<WaitingApprovalCardProps> = ({
  meeting,
  isRequesting,
  isCancelling,
  onBack,
  onCancelRequest,
  onRequestAgain,
}) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();
  const countdown = useMeetingCountdown(meeting.expires_at);

  const isRejected = meeting.my_join_status === 'rejected';

  return (
    <Flex
      vertical
      justify="center"
      align="center"
      style={{
        minHeight: '100%',
        padding: 24,
        background: token.colorBgLayout,
      }}
    >
      <Card
        style={{
          width: '100%',
          maxWidth: 480,
          borderRadius: token.borderRadiusLG,
          border: `1px solid ${token.colorBorderSecondary}`,
          boxShadow: token.boxShadowSecondary,
        }}
      >
        <Flex vertical align="center" gap={16} style={{ textAlign: 'center', padding: '8px 0' }}>
          {!isRejected && <Spin size="large" />}

          <div>
            <Typography.Title level={4} style={{ marginBottom: 4 }}>
              {meeting.title}
            </Typography.Title>
            <Space size={8} wrap style={{ justifyContent: 'center' }}>
              <Space size={6}>
                <Avatar
                  size="small"
                  src={meeting.admin_avatar_url || undefined}
                  icon={<UserOutlined />}
                />
                <Typography.Text type="secondary">
                  <CrownOutlined style={{ color: token.colorWarning, marginRight: 4 }} />
                  {meeting.admin_name}
                </Typography.Text>
              </Space>
              <Tag
                icon={<ClockCircleOutlined />}
                color={countdown.isEndingSoon ? 'warning' : 'processing'}
              >
                {t('expiresInBadge', {
                  time: countdown.formatted,
                  defaultValue: 'Ends in {{time}}',
                })}
              </Tag>
            </Space>
          </div>

          {isRejected ? (
            <Alert
              type="error"
              showIcon
              style={{ width: '100%', textAlign: 'left' }}
              message={t('requestDeclinedTitle', {
                defaultValue: 'Join request was declined',
              })}
              description={t('requestDeclinedBody', {
                admin: meeting.admin_name,
                defaultValue:
                  'The room admin ({{admin}}) declined your request. You can send another request or go back.',
              })}
            />
          ) : (
            <Alert
              type="info"
              showIcon
              style={{ width: '100%', textAlign: 'left' }}
              message={t('waitingApprovalTitle', {
                defaultValue: 'Waiting for room admin approval...',
              })}
              description={t('waitingApprovalBody', {
                admin: meeting.admin_name,
                defaultValue:
                  'Your request has been sent to {{admin}}. You will enter the meeting automatically as soon as you are approved.',
              })}
            />
          )}

          <Flex justify="center" gap={10} wrap="wrap" style={{ marginTop: 8 }}>
            <Button icon={<ArrowLeftOutlined />} onClick={onBack}>
              {t('backToMeetingsButton', { defaultValue: 'Back to Rooms' })}
            </Button>

            {isRejected ? (
              <Button
                type="primary"
                icon={<ReloadOutlined />}
                loading={isRequesting}
                onClick={onRequestAgain}
              >
                {t('requestAgainButton', { defaultValue: 'Request Again' })}
              </Button>
            ) : (
              <Button danger loading={isCancelling} onClick={onCancelRequest}>
                {t('cancelRequestButton', { defaultValue: 'Cancel Request' })}
              </Button>
            )}
          </Flex>
        </Flex>
      </Card>
    </Flex>
  );
};
