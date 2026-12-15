import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { createFirebaseAccess, readFirebaseConfig } from './storage/firebaseAccess';
import './styles/tokens.css';
import './styles/base.css';

const config = readFirebaseConfig(import.meta.env);
const auth = config && createFirebaseAccess(config);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App auth={auth} />
  </StrictMode>,
);
