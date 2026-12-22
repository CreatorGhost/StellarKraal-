import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';

export interface AdminUser {
  id: string;
  username: string;
  email: string;
  role: string;
  status: string;
  createdAt?: string;
  lastLogin?: string;
}

export interface ModerationItem {
  id: string;
  type: string;
  content: string;
  reportedBy?: string;
  reason?: string;
  status: string;
  createdAt?: string;
}

export interface AdminStatistics {
  totalUsers: number;
  activeUsers: number;
  totalContent: number;
  pendingModeration: number;
  [key: string]: number;
}

export interface AdminState {
  currentPage: string;
  users: AdminUser[];
  moderationQueue: ModerationItem[];
  statistics: AdminStatistics | null;
  loading: boolean;
  error: string | null;
}

const initialState: AdminState = {
  currentPage: 'dashboard',
  users: [],
  moderationQueue: [],
  statistics: null,
  loading: false,
  error: null,
};

export const fetchUsers = createAsyncThunk<AdminUser[], void, { rejectValue: string }>(
  'admin/fetchUsers',
  async (_, { rejectWithValue }) => {
    try {
      const response = await fetch('/api/admin/users');
      if (!response.ok) {
        throw new Error(`Failed to fetch users: ${response.status}`);
      }
      return (await response.json()) as AdminUser[];
    } catch (error) {
      return rejectWithValue(error instanceof Error ? error.message : 'Failed to fetch users');
    }
  }
);

export const fetchModerationQueue = createAsyncThunk<
  ModerationItem[],
  void,
  { rejectValue: string }
>('admin/fetchModerationQueue', async (_, { rejectWithValue }) => {
  try {
    const response = await fetch('/api/admin/moderation');
    if (!response.ok) {
      throw new Error(`Failed to fetch moderation queue: ${response.status}`);
    }
    return (await response.json()) as ModerationItem[];
  } catch (error) {
    return rejectWithValue(
      error instanceof Error ? error.message : 'Failed to fetch moderation queue'
    );
  }
});

export const fetchStatistics = createAsyncThunk<
  AdminStatistics,
  void,
  { rejectValue: string }
>('admin/fetchStatistics', async (_, { rejectWithValue }) => {
  try {
    const response = await fetch('/api/admin/statistics');
    if (!response.ok) {
      throw new Error(`Failed to fetch statistics: ${response.status}`);
    }
    return (await response.json()) as AdminStatistics;
  } catch (error) {
    return rejectWithValue(
      error instanceof Error ? error.message : 'Failed to fetch statistics'
    );
  }
});

const adminSlice = createSlice({
  name: 'admin',
  initialState,
  reducers: {
    setCurrentPage: (state, action: PayloadAction<{ pageName: string; routePath: string }>) => {
      state.currentPage = action.payload.pageName;
    },
    setUsers: (state, action: PayloadAction<AdminUser[]>) => {
      state.users = action.payload;
    },
    setModerationQueue: (state, action: PayloadAction<ModerationItem[]>) => {
      state.moderationQueue = action.payload;
    },
    setStatistics: (state, action: PayloadAction<AdminStatistics | null>) => {
      state.statistics = action.payload;
    },
    clearAdminError: (state) => {
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchUsers.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchUsers.fulfilled, (state, action) => {
        state.loading = false;
        state.users = action.payload;
      })
      .addCase(fetchUsers.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? 'Failed to fetch users';
      })
      .addCase(fetchModerationQueue.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchModerationQueue.fulfilled, (state, action) => {
        state.loading = false;
        state.moderationQueue = action.payload;
      })
      .addCase(fetchModerationQueue.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? 'Failed to fetch moderation queue';
      })
      .addCase(fetchStatistics.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(fetchStatistics.fulfilled, (state, action) => {
        state.loading = false;
        state.statistics = action.payload;
      })
      .addCase(fetchStatistics.rejected, (state, action) => {
        state.loading = false;
        state.error = action.payload ?? 'Failed to fetch statistics';
      });
  },
});

export const {
  setCurrentPage,
  setUsers,
  setModerationQueue,
  setStatistics,
  clearAdminError,
} = adminSlice.actions;

export const selectCurrentPage = (state: { admin: AdminState }) => state.admin.currentPage;
export const selectUsers = (state: { admin: AdminState }) => state.admin.users;
export const selectModerationQueue = (state: { admin: AdminState }) =>
  state.admin.moderationQueue;
export const selectStatistics = (state: { admin: AdminState }) => state.admin.statistics;
export const selectAdminLoading = (state: { admin: AdminState }) => state.admin.loading;
export const selectAdminError = (state: { admin: AdminState }) => state.admin.error;

export default adminSlice.reducer;