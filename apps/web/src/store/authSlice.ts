import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from './store';

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
}

interface AuthState {
  accessToken: string | null;
  user: UserDTO | null;
}

const initialState: AuthState = {
  accessToken: null,
  user: null,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials(state, action: PayloadAction<{ accessToken: string; user: UserDTO | null }>) {
      state.accessToken = action.payload.accessToken;
      state.user = action.payload.user;
    },
    clearCredentials(state) {
      state.accessToken = null;
      state.user = null;
    },
  },
});

export const { setCredentials, clearCredentials } = authSlice.actions;
export default authSlice.reducer;

export const selectAccessToken = (state: RootState): string | null => state.auth.accessToken;
export const selectCurrentUser = (state: RootState): UserDTO | null => state.auth.user;
export const selectIsAuthenticated = (state: RootState): boolean => state.auth.accessToken !== null;
