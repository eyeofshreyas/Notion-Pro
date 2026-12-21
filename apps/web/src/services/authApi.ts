import type { ApiResponse } from '@notion-pro/shared-types';
import { apiClient, readCsrfToken } from './apiClient';
import { setCredentials, type UserDTO } from '../store/authSlice';

interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

interface LoginRequest {
  email: string;
  password: string;
}

interface LoginResponse {
  accessToken: string;
  user: UserDTO;
}

// The backend's HTTP status always agrees with the envelope's `success`
// flag, so by the time we get here `response.success` is true — this just
// narrows the type to unwrap the envelope for callers.
function unwrap<T>(response: ApiResponse<T>): T {
  if (!response.success) {
    throw new Error(response.error.message);
  }
  return response.data;
}

export const authApi = apiClient.injectEndpoints({
  endpoints: (builder) => ({
    register: builder.mutation<UserDTO, RegisterRequest>({
      query: (body) => ({ url: '/auth/register', method: 'POST', body }),
      transformResponse: (response: ApiResponse<UserDTO>) => unwrap(response),
    }),
    login: builder.mutation<LoginResponse, LoginRequest>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      transformResponse: (response: ApiResponse<LoginResponse>) => unwrap(response),
      async onQueryStarted(_args, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled;
        dispatch(setCredentials({ accessToken: data.accessToken, user: data.user }));
      },
    }),
    logout: builder.mutation<null, void>({
      query: () => ({
        url: '/auth/logout',
        method: 'POST',
        headers: { 'X-CSRF-Token': readCsrfToken() ?? '' },
      }),
      transformResponse: (response: ApiResponse<null>) => unwrap(response),
    }),
    getMe: builder.query<UserDTO, void>({
      query: () => '/auth/me',
      transformResponse: (response: ApiResponse<UserDTO>) => unwrap(response),
    }),
  }),
});

export const { useRegisterMutation, useLoginMutation, useLogoutMutation, useGetMeQuery } = authApi;
