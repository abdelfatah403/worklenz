import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Avatar,
  Badge,
  Button,
  Drawer,
  Empty,
  Flex,
  List,
  Space,
  Spin,
  Tag,
  Typography,
  CheckOutlined,
  CloseOutlined,
  UserOutlined,
  theme,
} from '@/shared/antd-imports';
import { IMeetingJoinRequestItem } from '@/types/meetings/meetings.types';

interface AdminJoinRequestsDrawerProps {
  open: boolean;
  meetingTitle: string;
  requests: IMeetingJoinRequestItem[];
  isLoading: boolean;
  respondingId: string | null;
  onClose: () => void;
  onRespond: (requestId: string, action: 'approve' | 'reject') => void;
}

export const AdminJoinRequestsDrawer: React.FC<AdminJoinRequestsDrawerProps> = ({
  open,
  meetingTitle,
  requests,
  isLoading,
  respondingId,
  onClose,
  onRespond,
}) => {
  const { t } = useTranslation('meetings');
  const { token } = theme.useToken();

  const pendingRequests = requests.filter(r => r.status === 'pending');
  const processedRequests = requests.filter(r => r.status !== 'pending');

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={400}
      title={
        <Space size={8}>
          <span>{t('joinRequestsTitle', { defaultValue: 'Join Requests' })}</span>
          {pendingRequests.length > 0 && <Badge count={pendingRequests.length} />}
        </Space>
      }
    >
      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 16, fontSize: 13 }}>
        {t('joinRequestsSubtitle', {
          title: meetingTitle,
          defaultValue: 'Manage who can enter "{{title}}"',
        })}
      </Typography.Text>

      {isLoading ? (
        <Flex justify="center" align="center" style={{ padding: 40 }}>
          <Spin />
        </Flex>
      ) : requests.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t('noJoinRequests', {
            defaultValue: 'No one has requested to join this room yet.',
          })}
        />
      ) : (
        <Flex vertical gap={20}>
          <div>
            <Typography.Text strong style={{ fontSize: 13 }}>
              {t('pendingSectionTitle', {
                count: pendingRequests.length,
                defaultValue: 'Waiting for Approval ({{count}})',
              })}
            </Typography.Text>

            {pendingRequests.length === 0 ? (
              <Typography.Text
                type="secondary"
                style={{ display: 'block', marginTop: 8, fontSize: 12 }}
              >
                {t('noPendingRequestsNow', {
                  defaultValue: 'No participants are waiting right now.',
                })}
              </Typography.Text>
            ) : (
              <List
                style={{ marginTop: 8 }}
                dataSource={pendingRequests}
                renderItem={item => (
                  <List.Item
                    style={{
                      padding: '10px 12px',
                      marginBottom: 8,
                      borderRadius: token.borderRadius,
                      border: `1px solid ${token.colorBorderSecondary}`,
                      background: token.colorFillAlter,
                    }}
                  >
                    <Flex
                      justify="space-between"
                      align="center"
                      gap={12}
                      style={{ width: '100%' }}
                    >
                      <Flex align="center" gap={10} style={{ minWidth: 0, flex: 1 }}>
                        <Avatar src={item.avatar_url || undefined} icon={<UserOutlined />} />
                        <div style={{ minWidth: 0 }}>
                          <Typography.Text strong ellipsis style={{ display: 'block' }}>
                            {item.user_name}
                          </Typography.Text>
                          {item.user_email && (
                            <Typography.Text
                              type="secondary"
                              ellipsis
                              style={{ display: 'block', fontSize: 12 }}
                            >
                              {item.user_email}
                            </Typography.Text>
                          )}
                        </div>
                      </Flex>

                      <Space size={6}>
                        <Button
                          type="primary"
                          size="small"
                          icon={<CheckOutlined />}
                          loading={respondingId === item.id}
                          disabled={respondingId !== null && respondingId !== item.id}
                          onClick={() => onRespond(item.id, 'approve')}
                          aria-label={t('approveAction', { defaultValue: 'Approve' })}
                        >
                          {t('approveAction', { defaultValue: 'Approve' })}
                        </Button>
                        <Button
                          danger
                          size="small"
                          icon={<CloseOutlined />}
                          loading={respondingId === item.id}
                          disabled={respondingId !== null && respondingId !== item.id}
                          onClick={() => onRespond(item.id, 'reject')}
                          aria-label={t('declineAction', { defaultValue: 'Decline' })}
                        />
                      </Space>
                    </Flex>
                  </List.Item>
                )}
              />
            )}
          </div>

          {processedRequests.length > 0 && (
            <div>
              <Typography.Text strong style={{ fontSize: 13 }}>
                {t('processedSectionTitle', { defaultValue: 'Recent Decisions' })}
              </Typography.Text>
              <List
                style={{ marginTop: 8 }}
                size="small"
                dataSource={processedRequests}
                renderItem={item => (
                  <List.Item style={{ padding: '8px 4px' }}>
                    <Flex justify="space-between" align="center" style={{ width: '100%' }}>
                      <Space size={8}>
                        <Avatar
                          size="small"
                          src={item.avatar_url || undefined}
                          icon={<UserOutlined />}
                        />
                        <Typography.Text>{item.user_name}</Typography.Text>
                      </Space>
                      {item.status === 'approved' ? (
                        <Tag color="success">
                          {t('statusApproved', { defaultValue: 'Approved' })}
                        </Tag>
                      ) : (
                        <Space size={6}>
                          <Tag color="error">
                            {t('statusDeclined', { defaultValue: 'Declined' })}
                          </Tag>
                          <Button
                            type="link"
                            size="small"
                            onClick={() => onRespond(item.id, 'approve')}
                            loading={respondingId === item.id}
                          >
                            {t('allowNowAction', { defaultValue: 'Allow' })}
                          </Button>
                        </Space>
                      )}
                    </Flex>
                  </List.Item>
                )}
              />
            </div>
          )}
        </Flex>
      )}
    </Drawer>
  );
};
