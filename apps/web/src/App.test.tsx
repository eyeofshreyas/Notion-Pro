import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import App from './App';
import authReducer, { setCredentials } from './store/authSlice';
import { apiClient } from './services/apiClient';

function buildAuthenticatedStore() {
  const store = configureStore({
    reducer: {
      auth: authReducer,
      [apiClient.reducerPath]: apiClient.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(apiClient.middleware),
  });
  store.dispatch(
    setCredentials({ accessToken: 'token-1', user: { id: '1', name: 'A', email: 'a@b.com' } }),
  );
  return store;
}

test('renders the app heading at / when authenticated', () => {
  render(
    <Provider store={buildAuthenticatedStore()}>
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
  expect(screen.getByRole('heading', { name: 'Notion Pro' })).toBeInTheDocument();
});
