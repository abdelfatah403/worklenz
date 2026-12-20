import { lineDirection } from '@/utils/text-direction';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import {
  CheckSquareOutlined,
  ClearOutlined,
  DeleteOutlined,
  FileOutlined,
  FileTextOutlined,
  FolderOutlined,
  ProjectOutlined,
  ReloadOutlined,
  SearchOutlined,
  UndoOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import {
  Alert,
  Button,
  Empty,
  Flex,
  Input,
  Modal,
  Result,
  Segmented,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';

import { useDocumentTitle } from '@/hooks/useDoumentTItle';
import { calculateTimeGap } from '@/utils/calculate-time-gap';
import { decodeHtmlEntities } from '@/utils/html-entities';
import logger from '@/utils/errorLogger';
import { trashApiService } from '@/api/trash/trash.api.service';
import {
  ITrashItem,
  TrashErrorCode,
  TrashItemType,
} from '@/types/trash/trash.types';

const PAGE_SIZE = 20;
const DEFAULT_RETENTION_DAYS = 30;
const SEARCH_DEBOUNCE_MS = 350;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

type TypeFilter = 'all' | TrashItemType;

const TYPE_FILTERS: TypeFilter[] = ['all', 'project', 'task', 'client', 'document', 'file'];

const TYPE_ICONS: Record<TrashItemType, React.ReactNode> = {
  project: <ProjectOutlined />,
  task: <CheckSquareOutlined />,
  client: <UserOutlined />,
  document: <FileTextOutlined />,
  file: <FileOutlined />,
};

export const TrashPage: React.FC = () => {
  const { t } = useTranslation('trash');
  const { token } = theme.useToken();
  useDocumentTitle(t('title', { defaultValue: 'Trash' }));

  const [items, setItems] = useState<ITrashItem[]>([]);
  const [total, setTotal] = useState(0);
  const [retentionDays, setRetentionDays] = useState(DEFAULT_RETENTION_DAYS);
  const [page, setPage] = useState(1);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [isEmptying, setIsEmptying] = useState(false);
  const [modal, modalContextHolder] = Modal.useModal();

  const typeLabel = useCallback(
    (type: TypeFilter): string => {
      switch (type) {
        case 'project':
          return t('types.project', { defaultValue: 'Projects' });
        case 'task':
          return t('types.task', { defaultValue: 'Tasks' });
        case 'client':
          return t('types.client', { defaultValue: 'Clients' });
        case 'document':
          return t('types.document', { defaultValue: 'Docs' });
        case 'file':
          return t('types.file', { defaultValue: 'Files' });
        default:
          return t('types.all', { defaultValue: 'All' });
      }
    },
    [t]
  );

  const singularTypeLabel = useCallback(
    (type: TrashItemType): string => {
      switch (type) {
        case 'project':
          return t('typeSingular.project', { defaultValue: 'Project' });
        case 'task':
          return t('typeSingular.task', { defaultValue: 'Task' });
        case 'client':
          return t('typeSingular.client', { defaultValue: 'Client' });
        case 'document':
          return t('typeSingular.document', { defaultValue: 'Doc' });
        case 'file':
          return t('typeSingular.file', { defaultValue: 'File' });
      }
    },
    [t]
  );

  // Debounce the search box so every keystroke does not hit the server.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const res = await trashApiService.getTrash({
        type: typeFilter === 'all' ? null : typeFilter,
        search,
        page,
        size: PAGE_SIZE,
      });
      if (res.done) {
        setItems(res.body.data);
        setTotal(res.body.total);
        setRetentionDays(res.body.retention_days || DEFAULT_RETENTION_DAYS);
      } else {
        setHasError(true);
      }
    } catch (error) {
      logger.error('Failed to load trash', error);
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, [typeFilter, search, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const describeError = useCallback(
    (error: unknown): string => {
      const code = axios.isAxiosError(error)
        ? (error.response?.data?.body?.code as TrashErrorCode | undefined)
        : undefined;
      switch (code) {
        case 'NOT_FOUND':
          return t('errors.notFound', {
            defaultValue: 'This item is no longer in the trash. The list has been refreshed.',
          });
        case 'NAME_TAKEN':
          return t('errors.nameTaken', {
            defaultValue:
              'An active item with the same name already exists. Rename it first, then restore.',
          });
        case 'PROJECT_IN_TRASH':
          return t('errors.projectInTrash', { defaultValue: 'Restore the project first.' });
        case 'PARENT_IN_TRASH':
          return t('errors.parentInTrash', { defaultValue: 'Restore the parent task first.' });
        case 'IN_USE':
          return t('errors.inUse', {
            defaultValue: 'This item is still used by other data and cannot be deleted permanently.',
          });
        default:
          return t('errors.generic', { defaultValue: 'Something went wrong. Please try again.' });
      }
    },
    [t]
  );

  const handleRestore = useCallback(
    async (item: ITrashItem) => {
      setBusyKey(`${item.type}:${item.id}`);
      try {
        await trashApiService.restore(item.type, item.id);
        message.success(t('restored', { defaultValue: 'Restored from the trash' }));
        await load();
      } catch (error) {
        message.error(describeError(error));
        if (axios.isAxiosError(error) && error.response?.status === 404) await load();
      } finally {
        setBusyKey(null);
      }
    },
    [describeError, load, t]
  );

  const handleDeletePermanently = useCallback(
    (item: ITrashItem) => {
      modal.confirm({
        title: t('deleteConfirm.title', { defaultValue: 'Delete permanently?' }),
        content: t('deleteConfirm.content', {
          defaultValue:
            '"{{name}}" will be deleted for good. This cannot be undone.',
          name: decodeHtmlEntities(item.name),
        }),
        okText: t('deleteConfirm.ok', { defaultValue: 'Delete permanently' }),
        cancelText: t('cancel', { defaultValue: 'Cancel' }),
        okButtonProps: { danger: true },
        onOk: async () => {
          setBusyKey(`${item.type}:${item.id}`);
          try {
            await trashApiService.deletePermanently(item.type, item.id);
            message.success(t('deleted', { defaultValue: 'Deleted permanently' }));
            // Step back a page when the last row of a later page was just removed.
            if (items.length === 1 && page > 1) setPage(page - 1);
            else await load();
          } catch (error) {
            message.error(describeError(error));
            if (axios.isAxiosError(error) && error.response?.status === 404) await load();
          } finally {
            setBusyKey(null);
          }
        },
      });
    },
    [describeError, items.length, load, modal, page, t]
  );

  const handleEmptyTrash = useCallback(() => {
    modal.confirm({
      title: t('emptyConfirm.title', { defaultValue: 'Empty the trash?' }),
      content: t('emptyConfirm.content', {
        defaultValue:
          'Everything in the trash will be deleted for good. This cannot be undone.',
      }),
      okText: t('emptyConfirm.ok', { defaultValue: 'Empty trash' }),
      cancelText: t('cancel', { defaultValue: 'Cancel' }),
      okButtonProps: { danger: true },
      onOk: async () => {
        setIsEmptying(true);
        try {
          const res = await trashApiService.empty();
          const { deleted = 0, skipped = 0, failed = 0 } = res.body || {};
          if (skipped + failed > 0) {
            message.warning(
              t('emptyPartial', {
                defaultValue:
                  '{{deleted}} deleted, {{count}} could not be deleted because they are still in use.',
                deleted,
                count: skipped + failed,
              })
            );
          } else {
            message.success(t('emptied', { defaultValue: 'Trash emptied' }));
          }
          setPage(1);
          await load();
        } catch (error) {
          message.error(describeError(error));
        } finally {
          setIsEmptying(false);
        }
      },
    });
  }, [describeError, load, modal, t]);

  const daysLeft = useCallback((purgeAt: string): number => {
    const diff = new Date(purgeAt).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / MS_PER_DAY));
  }, []);

  const columns: ColumnsType<ITrashItem> = useMemo(
    () => [
      {
        title: t('columns.name', { defaultValue: 'Name' }),
        dataIndex: 'name',
        key: 'name',
        ellipsis: true,
        render: (_: string, item: ITrashItem) => (
          <Flex align="center" gap={8} style={{ minWidth: 0 }}>
            <span
              aria-hidden
              style={{ color: item.color_code || token.colorTextSecondary, display: 'inline-flex' }}
            >
              {TYPE_ICONS[item.type]}
            </span>
            <Typography.Text ellipsis style={{ minWidth: 0 }} {...lineDirection(item.name)}>
              {decodeHtmlEntities(item.name)}
            </Typography.Text>
          </Flex>
        ),
      },
      {
        title: t('columns.type', { defaultValue: 'Type' }),
        dataIndex: 'type',
        key: 'type',
        width: 110,
        responsive: ['md'],
        render: (type: TrashItemType) => <Tag style={{ margin: 0 }}>{singularTypeLabel(type)}</Tag>,
      },
      {
        title: t('columns.project', { defaultValue: 'Project' }),
        dataIndex: 'project_name',
        key: 'project',
        width: 180,
        ellipsis: true,
        responsive: ['lg'],
        render: (name: string | null) =>
          name ? (
            <Typography.Text type="secondary" ellipsis>
              {decodeHtmlEntities(name)}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">—</Typography.Text>
          ),
      },
      {
        title: t('columns.deletedBy', { defaultValue: 'Deleted by' }),
        dataIndex: 'deleted_by_name',
        key: 'deletedBy',
        width: 160,
        ellipsis: true,
        responsive: ['lg'],
        render: (name: string | null) => (
          <Typography.Text type="secondary" ellipsis>
            {name || '—'}
          </Typography.Text>
        ),
      },
      {
        title: t('columns.deleted', { defaultValue: 'Deleted' }),
        dataIndex: 'deleted_at',
        key: 'deletedAt',
        width: 150,
        responsive: ['md'],
        render: (value: string) => (
          <Tooltip title={new Date(value).toLocaleString()}>
            <Typography.Text type="secondary">{calculateTimeGap(value)}</Typography.Text>
          </Tooltip>
        ),
      },
      {
        title: t('columns.autoDelete', { defaultValue: 'Deleted for good in' }),
        dataIndex: 'purge_at',
        key: 'purgeAt',
        width: 160,
        responsive: ['lg'],
        render: (value: string) => {
          const days = daysLeft(value);
          return (
            <Typography.Text type={days <= 3 ? 'danger' : 'secondary'}>
              {t('daysLeft', { defaultValue: '{{count}} day(s)', count: days })}
            </Typography.Text>
          );
        },
      },
      {
        title: t('columns.actions', { defaultValue: 'Actions' }),
        key: 'actions',
        width: 120,
        align: 'right',
        render: (_: unknown, item: ITrashItem) => {
          const isBusy = busyKey === `${item.type}:${item.id}`;
          return (
            <Space size={4}>
              <Tooltip title={t('restore', { defaultValue: 'Restore' })}>
                <Button
                  type="text"
                  icon={<UndoOutlined />}
                  loading={isBusy}
                  disabled={busyKey !== null && !isBusy}
                  aria-label={t('restoreItem', {
                    defaultValue: 'Restore {{name}}',
                    name: decodeHtmlEntities(item.name),
                  })}
                  onClick={() => void handleRestore(item)}
                />
              </Tooltip>
              <Tooltip title={t('deletePermanently', { defaultValue: 'Delete permanently' })}>
                <Button
                  type="text"
                  danger
                  icon={<DeleteOutlined />}
                  disabled={busyKey !== null}
                  aria-label={t('deleteItem', {
                    defaultValue: 'Delete {{name}} permanently',
                    name: decodeHtmlEntities(item.name),
                  })}
                  onClick={() => handleDeletePermanently(item)}
                />
              </Tooltip>
            </Space>
          );
        },
      },
    ],
    [busyKey, daysLeft, handleDeletePermanently, handleRestore, singularTypeLabel, t, token]
  );

  const isFiltering = typeFilter !== 'all' || search.trim().length > 0;

  const renderBody = () => {
    if (hasError) {
      return (
        <Result
          status="warning"
          title={t('loadError.title', { defaultValue: 'Could not load the trash' })}
          subTitle={t('loadError.subtitle', { defaultValue: 'Check your connection and try again.' })}
          extra={
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => void load()}>
              {t('retry', { defaultValue: 'Retry' })}
            </Button>
          }
        />
      );
    }

    return (
      <Table<ITrashItem>
        rowKey={item => `${item.type}:${item.id}`}
        columns={columns}
        dataSource={items}
        loading={isLoading}
        size="middle"
        pagination={{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showSizeChanger: false,
          hideOnSinglePage: true,
          onChange: next => setPage(next),
        }}
        locale={{
          emptyText: (
            <Empty
              image={<FolderOutlined style={{ fontSize: 40, color: token.colorTextQuaternary }} />}
              description={
                isFiltering
                  ? t('emptyFiltered', { defaultValue: 'Nothing in the trash matches your filters' })
                  : t('empty', {
                      defaultValue:
                        'The trash is empty. Deleted projects, tasks, clients, docs and files will show up here.',
                    })
              }
            />
          ),
        }}
        scroll={{ x: 'max-content' }}
      />
    );
  };

  return (
    <Flex vertical gap={16} style={{ padding: token.paddingLG }}>
      {modalContextHolder}

      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {t('title', { defaultValue: 'Trash' })}
        </Typography.Title>
        <Button
          danger
          icon={<ClearOutlined />}
          loading={isEmptying}
          disabled={isLoading || hasError || (total === 0 && !isFiltering)}
          onClick={handleEmptyTrash}
        >
          {t('emptyTrash', { defaultValue: 'Empty trash' })}
        </Button>
      </Flex>

      <Alert
        type="info"
        showIcon
        message={t('retentionInfo', {
          defaultValue:
            'Deleted items stay here for {{count}} days, then they are deleted for good. Only owners and admins can see the trash.',
          count: retentionDays,
        })}
      />

      <Flex gap={12} wrap align="center" justify="space-between">
        <Segmented<TypeFilter>
          value={typeFilter}
          options={TYPE_FILTERS.map(type => ({ value: type, label: typeLabel(type) }))}
          onChange={value => {
            setTypeFilter(value);
            setPage(1);
          }}
        />
        <Input
          allowClear
          value={searchInput}
          onChange={e => setSearchInput(e.target.value)}
          prefix={<SearchOutlined />}
          placeholder={t('searchPlaceholder', { defaultValue: 'Search the trash' })}
          aria-label={t('searchPlaceholder', { defaultValue: 'Search the trash' })}
          style={{ maxWidth: 320, width: '100%' }}
        />
      </Flex>

      {renderBody()}
    </Flex>
  );
};

export default TrashPage;
