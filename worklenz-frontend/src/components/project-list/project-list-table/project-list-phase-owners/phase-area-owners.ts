import { IProjectPhaseOwner } from '@/types/project/projectViewModel.types';

/** Project areas that get their own owner column in the Projects list. */
export type PhaseArea = 'exterior' | 'interior';

const AREA_KEYWORD: Record<PhaseArea, string> = {
  exterior: 'exterior',
  interior: 'interior',
};

/**
 * Owners of the project's phases whose name contains the area's word ("Exterior" / "Interior"),
 * matched case-insensitively. Each owner keeps only the matching phases (for the
 * "<owner> — <phase>" tooltip); owners with no matching phase are left out. Order follows
 * `phase_owners`, which the API returns in the project's phase order.
 */
export const getPhaseAreaOwners = (
  owners: IProjectPhaseOwner[] | null | undefined,
  area: PhaseArea
): IProjectPhaseOwner[] => {
  const keyword = AREA_KEYWORD[area];
  return (owners ?? []).reduce<IProjectPhaseOwner[]>((result, owner) => {
    const phases = (owner.phases ?? []).filter(phase =>
      (phase ?? '').toLocaleLowerCase().includes(keyword)
    );
    if (phases.length > 0) result.push({ ...owner, phases });
    return result;
  }, []);
};
