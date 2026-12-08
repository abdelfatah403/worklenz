import { IReferenceItem, IReferenceItemData } from '@/types/project/reference-board.types';
import { newId } from './board-utils';

/*
 * Starting layout for a project's reference board: the sections VOOM uses on
 * its reference boards (client references, references, aerials, 360°
 * panoramas, stills, animation, post production), empty and ready for images.
 * Sizes and positions follow the "201-The Vie" board.
 */

const SECTION_FILL = '#d9d1c9';
const TITLE_FONT = 146;
const LABEL_FONT = 73;
const TITLE_HEIGHT = 295;
const LABEL_WIDTH = 693;
const LABEL_HEIGHT = 100;
const LABEL_Y = 649;
const PANORAMA_COUNT = 24;
const PANORAMA_STEP = 833;

interface ISection {
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  titleX: number;
  titleY: number;
  titleWidth: number;
  labels?: { text: string; x: number }[];
  notes?: { text: string; x: number; y: number }[];
}

const pad = (n: number) => String(n).padStart(2, '0');

const sections = (name: string): ISection[] => [
  {
    x: 0, y: 0, width: 5928, height: 7711,
    title: 'Client References :', titleX: 120, titleY: 81, titleWidth: 1587,
    notes: [{ text: 'Vegetation Zones:', x: 120, y: 478 }],
  },
  {
    x: 5963, y: 0, width: 5928, height: 7711,
    title: 'References :', titleX: 120, titleY: 81, titleWidth: 1129,
  },
  {
    x: 12218, y: 0, width: 2198, height: 5948,
    title: `${name} AERIALS`, titleX: 120, titleY: 81, titleWidth: 1916,
    labels: [
      { text: 'Cam 01', x: 193 },
      { text: 'Cam 02', x: 1272 },
    ],
  },
  {
    x: 14783, y: 0, width: 20295, height: 5948,
    title: `${name} 360° Panoramas`, titleX: 7855, titleY: 215, titleWidth: 4586,
    labels: Array.from({ length: PANORAMA_COUNT }, (_, i) => ({
      text: `Pan ${pad(i + 1)}`,
      x: 110 + i * PANORAMA_STEP,
    })),
  },
  {
    x: 35524, y: 0, width: 20295, height: 5948,
    title: `${name} Stills`, titleX: 7855, titleY: 215, titleWidth: 4586,
  },
  {
    x: 56401, y: 0, width: 20295, height: 5948,
    title: `${name} Animation`, titleX: 7855, titleY: 215, titleWidth: 4586,
  },
  {
    x: 12218, y: 6201, width: 2198, height: 1510,
    title: 'Post Production', titleX: 141, titleY: 71, titleWidth: 1916,
  },
  {
    x: 14783, y: 6201, width: 20295, height: 1510,
    title: 'Post Production', titleX: 9190, titleY: 71, titleWidth: 1916,
  },
];

/** Board items for the starting layout, titled with the project's name. */
export const buildTemplateItems = (projectName: string): IReferenceItem[] => {
  const name = (projectName || '').trim().toUpperCase() || 'PROJECT';
  const items: IReferenceItem[] = [];
  let z = 1;
  const add = (
    type: IReferenceItem['type'],
    x: number,
    y: number,
    width: number,
    height: number,
    data: IReferenceItemData,
    zIndex = z++
  ) => items.push({ id: newId(), type, x, y, width, height, z_index: zIndex, data });

  for (const section of sections(name)) {
    add('frame', section.x, section.y, section.width, section.height, { text: '', fill: SECTION_FILL, font_size: 60 }, 0);
    add('shape', section.x + section.titleX, section.y + section.titleY, section.titleWidth, TITLE_HEIGHT, {
      text: section.title,
      bold: true,
      font_size: TITLE_FONT,
      fill: '#ffffff',
      stroke: '#595959',
      stroke_width: 3,
      color: '#1a1a1a',
      align: 'center',
    });
    const label: IReferenceItemData = { bold: true, font_size: LABEL_FONT, color: '#1a1a1a', align: 'center' };
    section.labels?.forEach(l =>
      add('text', section.x + l.x, section.y + LABEL_Y, LABEL_WIDTH, LABEL_HEIGHT, { ...label, text: l.text })
    );
    section.notes?.forEach(n =>
      add('text', section.x + n.x, section.y + n.y, LABEL_WIDTH, LABEL_HEIGHT, { ...label, text: n.text })
    );
  }

  return items;
};
