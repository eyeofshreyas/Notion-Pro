import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { ProtectedRoute } from './ProtectedRoute';
import authReducer, { setCredentials } from '../store/authSlice';
import { apiClient } from '../services/apiClient';

function buildStore(authenticated: boolean) {
  const store = configureStore({
    reducer: {
      auth: authReducer,
      [apiClient.reducerPath]: apiClient.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(apiClient.middleware),
  });
  if (authenticated) {
    store.dispatch(
      setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }),
    );
  }
  return store;
}

function renderProtected(authenticated: boolean) {
  render(
    <Provider store={buildStore(authenticated)}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <div>secret</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>login page</div>} />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
}

test('redirects to /login when not authenticated', () => {
  renderProtected(false);
  expect(screen.getByText('login page')).toBeInTheDocument();
});

test('renders children when authenticated', () => {
  renderProtected(true);
  expect(screen.getByText('secret')).toBeInTheDocument();
});
