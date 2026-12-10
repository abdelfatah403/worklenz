import { describe, expect, it } from 'vitest';

import { canAssignProjectTeamLeads } from './team-lead-assign-access';

describe('canAssignProjectTeamLeads', () => {
  it('is true for Owner and Admin without the flag', () => {
    expect(canAssignProjectTeamLeads({ owner: true, role_name: 'Owner' })).toBe(true);
    expect(canAssignProjectTeamLeads({ is_admin: true, role_name: 'Admin' })).toBe(true);
  });

  it('is true for a Member or Team Lead only when the flag is set', () => {
    expect(canAssignProjectTeamLeads({ role_name: 'Member', can_assign_project_team_leads: true })).toBe(true);
    expect(canAssignProjectTeamLeads({ role_name: 'Team Lead', can_assign_project_team_leads: true })).toBe(true);
    expect(canAssignProjectTeamLeads({ role_name: 'Member', can_assign_project_team_leads: false })).toBe(false);
    expect(canAssignProjectTeamLeads({ role_name: 'Team Lead' })).toBe(false);
    expect(canAssignProjectTeamLeads({ role_name: 'Member' })).toBe(false);
  });

  it('is false for guests and when there is no session', () => {
    expect(canAssignProjectTeamLeads({ is_guest: true, can_assign_project_team_leads: true })).toBe(false);
    expect(canAssignProjectTeamLeads(null)).toBe(false);
    expect(canAssignProjectTeamLeads(undefined)).toBe(false);
  });
});
