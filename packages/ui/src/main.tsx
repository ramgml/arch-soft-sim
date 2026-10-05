import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { initShareRouting } from './shareRoute';
import './styles.css';

// `#s=<fragment>` share links restore scenario + params + seed (architecture § 6)
initShareRouting();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
