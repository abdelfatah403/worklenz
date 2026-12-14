import { describe, expect, it } from 'vitest';
import {
  PROJECT_TYPE_DEFINITIONS,
  REAL_ESTATE_PROJECT_TYPE_DEFINITIONS,
  isRealEstateProjectType,
  toProjectType,
} from './project-types';

describe('project types', () => {
  it('offers General and Software first, then the real-estate types with their colors', () => {
    expect(PROJECT_TYPE_DEFINITIONS.map(({ value }) => value)).toEqual([
      'general',
      'software',
      'apartments',
      'villas',
      'apartments_villas',
      'mall',
      'residential_tower',
      'commercial_tower',
      'apartments_mall',
      'lands',
    ]);
    expect(
      REAL_ESTATE_PROJECT_TYPE_DEFINITIONS.map(({ defaultLabel, color }) => [defaultLabel, color])
    ).toEqual([
      ['Apartments', '#4986FF'],
      ['Villas', '#259B68'],
      ['Apartments & Villas', '#169C9B'],
      ['Mall', '#F59E0B'],
      ['Residential Tower', '#7955C7'],
      ['Commercial Tower', '#344563'],
      ['Apartments & Mall', '#D65D8C'],
      ['Lands', '#B49A72'],
    ]);
  });

  it('uses unique values and translation keys', () => {
    const values = PROJECT_TYPE_DEFINITIONS.map(({ value }) => value);
    const keys = PROJECT_TYPE_DEFINITIONS.map(({ labelKey }) => labelKey);
    expect(new Set(values).size).toBe(values.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('falls back to general for an unknown or missing type', () => {
    expect(toProjectType('villas')).toBe('villas');
    expect(toProjectType('software')).toBe('software');
    expect(toProjectType('spaceship')).toBe('general');
    expect(toProjectType(undefined)).toBe('general');
  });

  it('tells descriptive real-estate types from the behavioural ones', () => {
    expect(isRealEstateProjectType('lands')).toBe(true);
    expect(isRealEstateProjectType('general')).toBe(false);
    expect(isRealEstateProjectType('software')).toBe(false);
    expect(isRealEstateProjectType(undefined)).toBe(false);
  });
});
