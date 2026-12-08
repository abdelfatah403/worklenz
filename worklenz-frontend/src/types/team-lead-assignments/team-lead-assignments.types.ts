/** A Team Lead of the team, flagged with whether they are assigned to the project being edited. */
export interface IAssignableTeamLead {
  id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  assigned: boolean;
}

/** A project of the team, flagged with whether the Team Lead being edited is assigned to it. */
export interface IAssignableProject {
  id: string;
  name: string;
  color_code: string | null;
  assigned: boolean;
}
