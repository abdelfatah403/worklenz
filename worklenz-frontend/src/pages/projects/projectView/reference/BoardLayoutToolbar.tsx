import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AppstoreOutlined,
  ColumnWidthOutlined,
  CompressOutlined,
  ExpandAltOutlined,
  ExportOutlined,
  FontSizeOutlined,
  MinusOutlined,
  PlusOutlined,
  DragOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
  CloseCircleOutlined,
} from '@ant-design/icons';
import { Button, Flex, Input, Popover, Switch, Tooltip, Typography, theme } from '@/shared/antd-imports';

import { IReferenceLayout } from '@/types/project/reference-board.types';
import { GRID_PRESET, MAX_GRID_TRACKS, isSlotFilled } from './board-layouts';
import { BoardLayoutPicker } from './BoardLayoutPicker';

/** Gap, padding and corner radius choices, in screen pixels at the current zoom. */
export const LAYOUT_SPACINGS = [0, 4, 8, 16, 24, 40];

export interface ILayoutSpacing {
  gap?: number;
  padding?: number;
  radius?: number;
}

interface BoardLayoutToolbarProps {
  layout: IReferenceLayout;
  /** Board zoom, to show the spacing values in screen pixels. */
  scale: number;
  activeSlot: number | null;
  isEditingSlot: boolean;
  onChangeLayout: (presetKey: string, rows: number, cols: number) => void;
  onSpacing: (change: ILayoutSpacing) => void;
  onAddTrack: (axis: 'row' | 'col') => void;
  onRemoveTrack: (axis: 'row' | 'col') => void;
  onToggleCaptions: () => void;
  onSlotAdd: () => void;
  onSlotFit: () => void;
  onSlotEdit: (isOn: boolean) => void;
  onSlotZoom: (factor: number) => void;
  onSlotCaption: (text: string) => void;
  onSlotClear: () => void;
  onSlotPopOut: () => void;
}

/** The part of the selection toolbar shown for one selected layout: its grid, spacing and the picked slot. */
export const BoardLayoutToolbar = ({
  layout,
  scale,
  activeSlot,
  isEditingSlot,
  onChangeLayout,
  onSpacing,
  onAddTrack,
  onRemoveTrack,
  onToggleCaptions,
  onSlotAdd,
  onSlotFit,
  onSlotEdit,
  onSlotZoom,
  onSlotCaption,
  onSlotClear,
  onSlotPopOut,
}: BoardLayoutToolbarProps) => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const slot = activeSlot !== null ? layout.slots[activeSlot] : undefined;
  const hasPicture = isSlotFilled(slot);
  const [caption, setCaption] = useState(slot?.caption ?? '');
  useEffect(() => {
    setCaption(slot?.caption ?? '');
    // Only when another slot is picked or its saved caption changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSlot, slot?.caption]);

  const isGrid = layout.preset === GRID_PRESET;
  const divider = <span style={{ width: 1, alignSelf: 'stretch', margin: '2px 4px', background: token.colorBorderSecondary }} />;
  const iconButton = (label: string, icon: React.ReactNode, onClick: () => void, extra: { disabled?: boolean; active?: boolean; danger?: boolean } = {}) => (
    <Tooltip title={label}>
      <Button
        type={extra.active ? 'primary' : 'text'}
        ghost={extra.active}
        size="small"
        danger={extra.danger}
        disabled={extra.disabled}
        icon={icon}
        aria-label={label}
        aria-pressed={extra.active}
        onClick={onClick}
      />
    </Tooltip>
  );

  const spacingRow = (label: string, key: keyof ILayoutSpacing, value: number) => (
    <Flex vertical gap={4} role="group" aria-label={label}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
      </Typography.Text>
      <Flex gap={4} wrap="wrap">
        {LAYOUT_SPACINGS.map(size => {
          const isActive = Math.round(value * scale) === size;
          return (
            <Button key={size} size="small" type={isActive ? 'primary' : 'default'} aria-pressed={isActive} onClick={() => onSpacing({ [key]: size })}>
              {t('referenceStrokeWidthValue', { defaultValue: '{{width}} px', width: size })}
            </Button>
          );
        })}
      </Flex>
    </Flex>
  );

  const changeLabel = t('referenceLayoutChange', { defaultValue: 'Change layout' });
  const spacingLabel = t('referenceLayoutSpacing', { defaultValue: 'Gap, padding and corners' });

  return (
    <>
      <Popover
        trigger="click"
        placement="bottom"
        open={isPickerOpen}
        onOpenChange={setIsPickerOpen}
        content={
          <BoardLayoutPicker
            onPick={(presetKey, rows, cols) => {
              setIsPickerOpen(false);
              onChangeLayout(presetKey, rows, cols);
            }}
          />
        }
      >
        <Tooltip title={changeLabel}>
          <Button type="text" size="small" icon={<AppstoreOutlined />} aria-label={changeLabel} />
        </Tooltip>
      </Popover>
      <Popover
        trigger="click"
        placement="bottom"
        content={
          <Flex vertical gap={8} data-board-ui style={{ maxWidth: 300 }}>
            {spacingRow(t('referenceLayoutGap', { defaultValue: 'Gap between images' }), 'gap', layout.gap)}
            {spacingRow(t('referenceLayoutPadding', { defaultValue: 'Padding around' }), 'padding', layout.padding)}
            {spacingRow(t('referenceLayoutRadius', { defaultValue: 'Rounded corners' }), 'radius', layout.radius)}
            <Flex align="center" gap={8}>
              <Switch size="small" checked={Boolean(layout.captions)} onChange={onToggleCaptions} aria-label={t('referenceLayoutCaptions', { defaultValue: 'Captions under images' })} />
              <Typography.Text>{t('referenceLayoutCaptions', { defaultValue: 'Captions under images' })}</Typography.Text>
            </Flex>
          </Flex>
        }
      >
        <Tooltip title={spacingLabel}>
          <Button type="text" size="small" icon={<ColumnWidthOutlined />} aria-label={spacingLabel} />
        </Tooltip>
      </Popover>
      {isGrid && (
        <>
          {iconButton(t('referenceLayoutAddRow', { defaultValue: 'Add a row' }), <RowIcon isAdd />, () => onAddTrack('row'), { disabled: layout.rows.length >= MAX_GRID_TRACKS })}
          {iconButton(t('referenceLayoutRemoveRow', { defaultValue: 'Remove a row' }), <RowIcon />, () => onRemoveTrack('row'), { disabled: layout.rows.length <= 1 })}
          {iconButton(t('referenceLayoutAddColumn', { defaultValue: 'Add a column' }), <RowIcon isAdd isColumn />, () => onAddTrack('col'), { disabled: layout.cols.length >= MAX_GRID_TRACKS })}
          {iconButton(t('referenceLayoutRemoveColumn', { defaultValue: 'Remove a column' }), <RowIcon isColumn />, () => onRemoveTrack('col'), { disabled: layout.cols.length <= 1 })}
        </>
      )}
      {activeSlot !== null && (
        <>
          {divider}
          {!hasPicture && iconButton(t('referenceLayoutAddImage', { defaultValue: 'Add an image to this slot' }), <PlusOutlined />, onSlotAdd)}
          {hasPicture && (
            <>
              {iconButton(
                slot?.fit === 'contain'
                  ? t('referenceLayoutFitCover', { defaultValue: 'Fill the slot (crop)' })
                  : t('referenceLayoutFitContain', { defaultValue: 'Show the whole image' }),
                slot?.fit === 'contain' ? <ExpandAltOutlined /> : <CompressOutlined />,
                onSlotFit
              )}
              {iconButton(t('referenceLayoutAdjust', { defaultValue: 'Move the image inside its slot' }), <DragOutlined />, () => onSlotEdit(!isEditingSlot), { active: isEditingSlot })}
              {isEditingSlot && (
                <>
                  {iconButton(t('referenceLayoutSlotZoomOut', { defaultValue: 'Zoom the image out' }), <ZoomOutOutlined />, () => onSlotZoom(1 / 1.2), { disabled: (slot?.zoom ?? 1) <= 1 })}
                  {iconButton(t('referenceLayoutSlotZoomIn', { defaultValue: 'Zoom the image in' }), <ZoomInOutlined />, () => onSlotZoom(1.2))}
                </>
              )}
              {iconButton(t('referenceLayoutPopOut', { defaultValue: 'Take the image out onto the board' }), <ExportOutlined />, onSlotPopOut)}
              {iconButton(t('referenceLayoutClearSlot', { defaultValue: 'Remove the image from this slot' }), <CloseCircleOutlined />, onSlotClear, { danger: true })}
            </>
          )}
          {layout.captions && (
            <Popover
              trigger="click"
              placement="bottom"
              content={
                <Flex gap={4} data-board-ui style={{ width: 260 }}>
                  <Input
                    size="small"
                    maxLength={120}
                    value={caption}
                    placeholder={t('referenceLayoutCaptionPlaceholder', { defaultValue: 'Caption for this image' })}
                    aria-label={t('referenceLayoutCaption', { defaultValue: 'Caption' })}
                    onChange={e => setCaption(e.target.value)}
                    onPressEnter={() => onSlotCaption(caption)}
                    onBlur={() => caption !== (slot?.caption ?? '') && onSlotCaption(caption)}
                  />
                </Flex>
              }
            >
              <Tooltip title={t('referenceLayoutCaption', { defaultValue: 'Caption' })}>
                <Button type="text" size="small" icon={<FontSizeOutlined />} aria-label={t('referenceLayoutCaption', { defaultValue: 'Caption' })} />
              </Tooltip>
            </Popover>
          )}
          {divider}
        </>
      )}
    </>
  );
};

/** Row / column with a plus or minus, for the grid buttons (Ant Design has no such icons). */
const RowIcon = ({ isAdd = false, isColumn = false }: { isAdd?: boolean; isColumn?: boolean }) => (
  <span role="img" aria-hidden className="anticon" style={{ position: 'relative' }}>
    <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" style={{ transform: isColumn ? 'rotate(-90deg)' : undefined }}>
      <rect x="1.5" y="2" width="13" height="4" rx="1" />
      <rect x="1.5" y="8" width="13" height="4" rx="1" strokeDasharray={isAdd ? undefined : '2 1.5'} />
    </svg>
    <span style={{ position: 'absolute', right: -5, bottom: -5, fontSize: 8, lineHeight: 1 }}>
      {isAdd ? <PlusOutlined /> : <MinusOutlined />}
    </span>
  </span>
);
