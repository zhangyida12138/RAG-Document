import '@mantine/core/styles.css';
import './styles/global.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { BrowserRouter } from 'react-router-dom';

import { AppRouter } from './app/router.tsx';
import { MessageHost } from './components/message.tsx';
import { SessionProvider } from './features/auth/session.tsx';
import { theme } from './theme.ts';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('缺少 #root 挂载节点（见 apps/web/index.html）');
}

createRoot(container).render(
  <StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <MessageHost />
      <BrowserRouter>
        <SessionProvider>
          <AppRouter />
        </SessionProvider>
      </BrowserRouter>
    </MantineProvider>
  </StrictMode>,
);
