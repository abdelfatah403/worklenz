import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { theme } from '@/shared/antd-imports';

import { IReferenceLayout } from '@/types/project/reference-board.types';
import { GRID_CHOICES, GRID_PRESET, MAX_GRID_TRACKS, MIXED_PRESETS, findPreset, slotRects } from './board-layouts';

interface BoardLayoutPickerProps {
  onPick: (presetKey: string, rows: number, cols: number) => void;
}

const THUMB_WIDTH = 64;
const THUMB_HEIGHT = 48;

/** The slots of a layout drawn small, as its thumbnail. */
export const LayoutThumbnail = ({ presetKey, rows, cols, color }: { presetKey: string; rows: number; cols: number; color: string }) => {
  const preset = findPreset(presetKey, rows, cols);
  const layout: IReferenceLayout = { preset: preset.key, cols: preset.cols, rows: preset.rows, slots: preset.cells.map(() => ({})), gap: 3, padding: 2, radius: 1.5 };
  return (
    <svg width={THUMB_WIDTH} height={THUMB_HEIGHT} viewBox={`0 0 ${THUMB_WIDTH} ${THUMB_HEIGHT}`} aria-hidden>
      {slotRects(layout, THUMB_WIDTH, THUMB_HEIGHT).map((rect, index) => (
        <rect key={index} x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx={1.5} fill={color} />
      ))}
    </svg>
  );
};

/**
 * Picker of ready-made image layouts: equal grids, mixed layouts and a rows x columns grid chosen
 * by moving over a small grid (as in a word processor's table picker).
 */
export const BoardLayoutPicker = ({ onPick }: BoardLayoutPickerProps) => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const [hover, setHover] = useState<{ rows: number; cols: number } | null>(null);

  const mixedLabels: Record<string, string> = {
    'big-left-2': t('referenceLayoutBigLeft2', { defaultValue: '1 large + 2 small' }),
    'big-left-3': t('referenceLayoutBigLeft3', { defaultValue: '1 large + 3 small' }),
    'two-big-three-strip': t('referenceLayoutTwoBigStrip', { defaultValue: '2 large + 3 small' }),
    'hero-top-3': t('referenceLayoutHeroTop', { defaultValue: 'Large on top + 3 below' }),
    'masonry-2': t('referenceLayoutMasonry', { defaultValue: '2 columns, mixed heights' }),
  };

  const tile = (key: string, label: string, presetKey: string, rows: number, cols: number) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      title={label}
      data-layout-choice={key}
      onClick={() => onPick(presetKey, rows, cols)}
      style={{
        padding: 4,
        borderRadius: 6,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgContainer,
        cursor: 'pointer',
        lineHeight: 0,
      }}
    >
      <LayoutThumbnail presetKey={presetKey} rows={rows} cols={cols} color={token.colorTextQuaternary} />
    </button>
  );

  const heading = (text: string) => (
    <div style={{ fontSize: 12, color: token.colorTextSecondary, margin: '2px 0 6px' }}>{text}</div>
  );

  return (
    <div data-board-ui style={{ width: 316 }}>
      {heading(t('referenceLayoutGrids', { defaultValue: 'Grids' }))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {GRID_CHOICES.map(([rows, cols]) =>
          tile(
            `grid-${rows}x${cols}`,
            t('referenceLayoutGridSize', { defaultValue: '{{rows}} × {{cols}} grid', rows, cols }),
            GRID_PRESET,
            rows,
            cols
          )
        )}
      </div>
      {heading(t('referenceLayoutMixed', { defaultValue: 'Mixed layouts' }))}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {MIXED_PRESETS.map(preset => tile(preset.key, mixedLabels[preset.key] ?? preset.key, preset.key, 2, 2))}
      </div>
      {heading(
        hover
          ? t('referenceLayoutGridSize', { defaultValue: '{{rows}} × {{cols}} grid', rows: hover.rows, cols: hover.cols })
          : t('referenceLayoutCustom', { defaultValue: 'Custom grid: choose rows × columns' })
      )}
      <div
        role="grid"
        aria-label={t('referenceLayoutCustom', { defaultValue: 'Custom grid: choose rows × columns' })}
        onMouseLeave={() => setHover(null)}
        style={{ display: 'grid', gridTemplateColumns: `repeat(${MAX_GRID_TRACKS}, 18px)`, gap: 3 }}
      >
        {Array.from({ length: MAX_GRID_TRACKS * MAX_GRID_TRACKS }, (_, index) => {
          const rows = Math.floor(index / MAX_GRID_TRACKS) + 1;
          const cols = (index % MAX_GRID_TRACKS) + 1;
          const isOn = hover ? rows <= hover.rows && cols <= hover.cols : false;
          const label = t('referenceLayoutGridSize', { defaultValue: '{{rows}} × {{cols}} grid', rows, cols });
          return (
            <button
              key={index}
              type="button"
              role="gridcell"
              aria-label={label}
              data-grid-cell={`${rows}x${cols}`}
              onMouseEnter={() => setHover({ rows, cols })}
              onFocus={() => setHover({ rows, cols })}
              onClick={() => onPick(GRID_PRESET, rows, cols)}
              style={{
                width: 18,
                height: 18,
                padding: 0,
                borderRadius: 3,
                border: `1px solid ${isOn ? token.colorPrimary : token.colorBorder}`,
                background: isOn ? token.colorPrimaryBg : token.colorBgContainer,
                cursor: 'pointer',
              }}
            />
          );
        })}
      </div>
    </div>
  );
};
