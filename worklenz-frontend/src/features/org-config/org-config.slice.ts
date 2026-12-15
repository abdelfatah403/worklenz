import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { orgConfigurationApiService } from '@/api/settings/org-configuration/org-configuration.api.service';

export interface IOrgConfig {
  restrict_task_creation: boolean;
  base_currency: string;
  /** How far back a manual time log may be dated. 0 means no limit. */
  timelog_backdate_limit_days: number;
  /** Whether the 24-hour daily time tracking limit is enforced across the organization. */
  enforce_daily_time_limit: boolean;
  /** Members can't edit dates, assignees, labels, phase and priority. */
  members_cannot_edit_task_fields: boolean;
  /** A task needs a Team Lead or Head approval before Done. */
  require_approval_before_done: boolean;
  /** A parent task can't be done until all its subtasks are done. */
  parent_done_requires_subtasks_done: boolean;
  /** Team Leads and Heads only assign tasks to their own team. */
  leads_assign_own_team_only: boolean;
}

interface OrgConfigState extends IOrgConfig {
  isLoading: boolean;
  /** True once a fetch has resolved, so consumers can avoid refetching per mount. */
  isInitialized: boolean;
  error: string | null;
}

/**
 * The task rules default to ON, as on the server, when a response does not carry them. The own-team
 * assignment rule is the exception: it is optional and OFF by default.
 */
const applyTaskRuleSettings = (state: OrgConfigState, payload: Partial<IOrgConfig>) => {
  state.members_cannot_edit_task_fields = payload.members_cannot_edit_task_fields !== false;
  state.require_approval_before_done = payload.require_approval_before_done !== false;
  state.parent_done_requires_subtasks_done = payload.parent_done_requires_subtasks_done !== false;
  // ON unless the server says an Owner/Admin switched it off.
  state.leads_assign_own_team_only = payload.leads_assign_own_team_only !== false;
};

const initialState: OrgConfigState = {
  restrict_task_creation: false,
  base_currency: 'USD',
  timelog_backdate_limit_days: 0,
  enforce_daily_time_limit: false,
  members_cannot_edit_task_fields: true,
  require_approval_before_done: true,
  parent_done_requires_subtasks_done: true,
  leads_assign_own_team_only: true,
  isLoading: false,
  isInitialized: false,
  error: null,
};

export const fetchOrgConfig = createAsyncThunk(
  'orgConfig/fetch',
  async (_, { rejectWithValue }) => {
    try {
      const res = await orgConfigurationApiService.getOrgConfiguration();
      return res.body as IOrgConfig;
    } catch (error: any) {
      return rejectWithValue(error?.message || 'Failed to fetch org configuration');
    }
  }
);

export const updateOrgConfig = createAsyncThunk(
  'orgConfig/update',
  async (config: Partial<IOrgConfig>, { rejectWithValue }) => {
    try {
      const res = await orgConfigurationApiService.updateOrgConfiguration(config);
      return res.body as IOrgConfig;
    } catch (error: any) {
      return rejectWithValue(error?.message || 'Failed to update org configuration');
    }
  }
);

const orgConfigSlice = createSlice({
  name: 'orgConfig',
  initialState,
  reducers: {
    setOrgConfig: (state, action: PayloadAction<IOrgConfig>) => {
      state.restrict_task_creation = action.payload.restrict_task_creation;
      state.base_currency = action.payload.base_currency || 'USD';
      state.timelog_backdate_limit_days = Number(action.payload.timelog_backdate_limit_days) || 0;
      state.enforce_daily_time_limit = Boolean(action.payload.enforce_daily_time_limit);
      applyTaskRuleSettings(state, action.payload);
    },
  },
  extraReducers: builder => {
    builder
      .addCase(fetchOrgConfig.pending, state => {
        state.isLoading = true;
        state.error = null;
      })
      .addCase(fetchOrgConfig.fulfilled, (state, action) => {
        state.isLoading = false;
        state.isInitialized = true;
        state.restrict_task_creation = action.payload.restrict_task_creation;
        state.base_currency = action.payload.base_currency || 'USD';
        state.timelog_backdate_limit_days = Number(action.payload.timelog_backdate_limit_days) || 0;
        state.enforce_daily_time_limit = Boolean(action.payload.enforce_daily_time_limit);
        applyTaskRuleSettings(state, action.payload);
      })
      .addCase(fetchOrgConfig.rejected, (state, action) => {
        state.isLoading = false;
        state.isInitialized = true;
        state.error = action.payload as string;
      })
      .addCase(updateOrgConfig.fulfilled, (state, action) => {
        state.restrict_task_creation = action.payload.restrict_task_creation;
        state.base_currency = action.payload.base_currency || 'USD';
        state.timelog_backdate_limit_days = Number(action.payload.timelog_backdate_limit_days) || 0;
        state.enforce_daily_time_limit = Boolean(action.payload.enforce_daily_time_limit);
        applyTaskRuleSettings(state, action.payload);
      });
  },
});

export const { setOrgConfig } = orgConfigSlice.actions;
export default orgConfigSlice.reducer;
