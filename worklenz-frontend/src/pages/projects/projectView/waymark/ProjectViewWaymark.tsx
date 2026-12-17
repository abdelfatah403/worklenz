import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Flex, Modal, Select, Spin, Typography, message } from 'antd';
import { TeamOutlined } from '@ant-design/icons';

import { useAppSelector } from '@/hooks/useAppSelector';
import projectWaymarkApiService, {
  IWaymarkAccessMember,
} from '@/api/projects/project-waymark.api.service';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';

/**
 * The Waymark app (public/waymark) runs in an iframe of the same origin. It reads this bridge from
 * its parent window: the project it belongs to and a `request` function that goes through the
 * app's API client (session, CSRF token, error handling).
 */
export interface IWaymarkBridge {
  projectId: string;
  /** Name of the project: its first board is named after it. */
  projectName?: string;
  request: (method: string, path: string, body?: unknown, signal?: AbortSignal) => Promise<unknown>;
  /** Address of a file of this project's Waymark (an image), loaded directly by the browser. */
  mediaUrl: (path: string) => string;
  /** Stores the image(s) of a node and returns the id of the stored panorama. */
  createPanorama: (
    mode: string,
    images: Blob[],
    signal?: AbortSignal,
    names?: string[],
    onProgress?: (fraction: number) => void
  ) => Promise<{ id: string }>;
  /** Copies a website from the user's computer (a folder or one HTML page). */
  createSite: (files: File[], paths: string[], onProgress?: (fraction: number) => void) => Promise<{ id: string }>;
  /** Address of a saved website copy, from the path the server gives. */
  siteUrl: (path: string) => string;
}

declare global {
  interface Window {
    __waymarkBridge?: IWaymarkBridge;
  }
}

const WAYMARK_APP_URL = '/waymark/index.html';
const FRAME_BACKGROUND = '#15141a';

interface IMemberOption {
  value: string;
  label: string;
}

export const ProjectViewWaymark = () => {
  const { t } = useTranslation('project-view');
  const projectId = useAppSelector(state => state.projectReducer.projectId);
  const projectName = useAppSelector(state => state.projectReducer.project?.name);
  // Read when the app asks, so a name that arrives late does not rebuild the bridge (and reload the app).
  const projectNameRef = useRef(projectName);
  projectNameRef.current = projectName;
  const [isBridgeReady, setIsBridgeReady] = useState(false);
  const [canManage, setCanManage] = useState(false);

  // The bridge must exist before the iframe loads, because the app reads it once at start.
  useEffect(() => {
    if (!projectId) return undefined;
    const bridge: IWaymarkBridge = {
      projectId,
      get projectName() {
        return projectNameRef.current || undefined;
      },
      request: (method, path, body, signal) =>
        projectWaymarkApiService.request(projectId, method, path, body, signal),
      mediaUrl: path => projectWaymarkApiService.mediaUrl(projectId, path),
      createPanorama: (mode, images, signal, names, onProgress) =>
        projectWaymarkApiService.createPanorama(projectId, mode, images, signal, names, onProgress),
      createSite: (files, paths, onProgress) =>
        projectWaymarkApiService.createSite(projectId, files, paths, onProgress),
      siteUrl: path => projectWaymarkApiService.siteUrl(path),
    };
    window.__waymarkBridge = bridge;
    setIsBridgeReady(true);
    return () => {
      if (window.__waymarkBridge === bridge) delete window.__waymarkBridge;
      setIsBridgeReady(false);
    };
  }, [projectId]);

  useEffect(() => {
    let isCurrent = true;
    projectWaymarkApiService
      .getAccess()
      .then(response => {
        if (isCurrent) setCanManage(response.body?.can_manage === true);
      })
      .catch(() => {
        if (isCurrent) setCanManage(false);
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  if (!projectId) return <Spin />;

  return (
    <Flex vertical gap={8} style={{ height: '100%' }}>
      {canManage && (
        <Flex justify="flex-end">
          <WaymarkAccessButton />
        </Flex>
      )}
      {isBridgeReady ? (
        <iframe
          key={projectId}
          title={t('waymarkFrameTitle', { defaultValue: 'Waymark roadmap board' })}
          src={WAYMARK_APP_URL}
          allowFullScreen
          style={{
            width: '100%',
            height: 'calc(100vh - 230px)',
            minHeight: 520,
            border: 0,
            borderRadius: 8,
            background: FRAME_BACKGROUND,
          }}
        />
      ) : (
        <Spin />
      )}
    </Flex>
  );
};

/** For Owners and Admins: who may use the Waymark tab. */
const WaymarkAccessButton = () => {
  const { t } = useTranslation('project-view');
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [options, setOptions] = useState<IMemberOption[]>([]);
  const [selected, setSelected] = useState<string[]>([]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setHasError(false);
    try {
      const [access, members] = await Promise.all([
        projectWaymarkApiService.getAccess(),
        teamMembersApiService.get(1, 1000, 'name', 'asc', null, true),
      ]);
      const listed: IWaymarkAccessMember[] = access.body?.members ?? [];
      setSelected(listed.map(member => member.id));
      setOptions(
        (members.body?.data ?? [])
          .filter(member => member.id)
          .map(member => ({
            value: member.id as string,
            label: [member.name, member.email].filter(Boolean).join(' · '),
          }))
      );
    } catch {
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const open = () => {
    setIsOpen(true);
    void load();
  };

  const save = async () => {
    setIsSaving(true);
    try {
      await projectWaymarkApiService.setAccess(selected);
      message.success(t('waymarkAccessSaved', { defaultValue: 'Waymark access saved' }));
      setIsOpen(false);
    } catch {
      message.error(t('waymarkAccessFailed', { defaultValue: 'Could not save Waymark access' }));
    } finally {
      setIsSaving(false);
    }
  };

  const filterOption = useMemo(
    () => (input: string, option?: IMemberOption) =>
      (option?.label ?? '').toLowerCase().includes(input.trim().toLowerCase()),
    []
  );

  return (
    <>
      <Button icon={<TeamOutlined />} onClick={open}>
        {t('waymarkAccessButton', { defaultValue: 'Who can use Waymark' })}
      </Button>
      <Modal
        open={isOpen}
        title={t('waymarkAccessTitle', { defaultValue: 'Who can use Waymark' })}
        onCancel={() => setIsOpen(false)}
        onOk={save}
        okText={t('waymarkAccessSave', { defaultValue: 'Save' })}
        cancelText={t('waymarkAccessCancel', { defaultValue: 'Cancel' })}
        okButtonProps={{ loading: isSaving, disabled: isLoading || hasError }}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary">
          {t('waymarkAccessHelp', {
            defaultValue:
              'Only these people see the Waymark tab in every project. Being in another team or department does not matter.',
          })}
        </Typography.Paragraph>
        {hasError && (
          <Alert
            type="error"
            showIcon
            message={t('waymarkAccessLoadFailed', { defaultValue: 'Could not load the list' })}
            action={
              <Button size="small" onClick={() => void load()}>
                {t('waymarkRetry', { defaultValue: 'Retry' })}
              </Button>
            }
          />
        )}
        {!hasError && (
          <Select
            mode="multiple"
            style={{ width: '100%' }}
            loading={isLoading}
            value={selected}
            options={options}
            onChange={setSelected}
            filterOption={filterOption}
            placeholder={t('waymarkAccessPlaceholder', { defaultValue: 'Choose people' })}
            aria-label={t('waymarkAccessTitle', { defaultValue: 'Who can use Waymark' })}
          />
        )}
      </Modal>
    </>
  );
};

export default ProjectViewWaymark;
