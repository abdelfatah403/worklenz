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

// A .htm page on purpose: the frontend's static server (`serve -s`) redirects any .html page to an
// extensionless URL that its single-page rewrite then answers with the Worklenz app.
const WAYMARK_APP_URL = '/waymark/waymark.htm';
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
  // Null until the server answered: whether this person is on the Waymark list.
  const [isAllowed, setIsAllowed] = useState<boolean | null>(null);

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

  const loadAccess = useCallback(async () => {
    try {
      const response = await projectWaymarkApiService.getAccess();
      setCanManage(response.body?.can_manage === true);
      setIsAllowed(response.body?.allowed === true);
    } catch {
      setCanManage(false);
      setIsAllowed(false);
    }
  }, []);

  useEffect(() => {
    void loadAccess();
  }, [loadAccess]);

  if (!projectId || isAllowed === null) return <Spin />;

  // An Owner or Admin who is not on the list yet: they choose who uses Waymark (themselves too).
  if (!isAllowed) {
    return (
      <Flex vertical align="center" justify="center" gap={12} style={{ minHeight: 360, textAlign: 'center', padding: 24 }}>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {t('waymarkSetupTitle', { defaultValue: 'Choose who uses Waymark' })}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ maxWidth: 520, margin: 0 }}>
          {t('waymarkSetupHelp', {
            defaultValue:
              'Waymark boards are open only to the people on its list, in every project. Add them here; add yourself to use the boards too.',
          })}
        </Typography.Paragraph>
        {canManage && <WaymarkAccessButton primary onSaved={() => void loadAccess()} />}
      </Flex>
    );
  }

  return (
    <Flex vertical gap={8} style={{ height: '100%' }}>
      {canManage && (
        <Flex justify="flex-end">
          <WaymarkAccessButton onSaved={() => void loadAccess()} />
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
const WaymarkAccessButton = ({ primary = false, onSaved }: { primary?: boolean; onSaved?: () => void }) => {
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
      onSaved?.();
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
      <Button type={primary ? 'primary' : 'default'} icon={<TeamOutlined />} onClick={open}>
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
