import {IUser} from "./user";
import type {IViewAsSessionInfo} from "../shared/view-as";

export interface IPassportSession extends IUser {
  id?: string;
  email?: string;
  name?: string;
  owner?: boolean;
  team_id?: string;
  organization_id?: string;
  team_member_id?: string;
  team_name?: string;
  is_admin?: boolean;
  is_member?: boolean;
  is_guest?: boolean;
  role_name?: string;
  /** Phase 5 — may create projects from templates (Owner/Admin always true). */
  can_create_projects_from_templates?: boolean;
  /** Per-member exception: may assign Team Leads to projects they can access (Owner/Admin always true). */
  can_assign_project_team_leads?: boolean;
  /** Per-member exception: may create tasks and subtasks in their projects whatever their role. */
  can_create_tasks?: boolean;
  is_google?: boolean;
  has_password?: boolean;
  build_v?: string;
  timezone?: string;
  timezone_name?: string;
  socket_id?: string;
  is_expired?: boolean;
  owner_id?: string;
  subscription_status?: string;
  mobile_app_banner_dismissed?: boolean;
  appsumo_popup_frequency_days?: number;
  entitlements?: {
    tier: "free" | "pro" | "business" | "enterprise";
    features: string[];
    guest_limit: number; // -1 = unlimited
    seat_limit: number | null; // -1 = unlimited, null = unknown
    primary_source: string;
    enforced: boolean; // true when gates follow entitlements (ENTITLEMENTS_ENFORCE=on)
  };
  business_features_enabled?: boolean;
  deployment_mode?: "cloud" | "self_hosted";
  avatar_url?: string;
  /** Set only on the session built for "View as" (shared/view-as.ts): who is viewing as this member. */
  view_as?: IViewAsSessionInfo;
}
