import './index.css';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserManager } from './components/BrowserManager';
import { setCurrentLanguage } from './host/i18n';
import { getBrowserManagerContext, waitMearlReady } from './host/mearl';

function App() {
  const [ready, setReady] = useState(false);
  const [accountsEnabled, setAccountsEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const info = await waitMearlReady();
        setCurrentLanguage(info?.locale);
        const ctx = await getBrowserManagerContext().catch(() => null);
        if (active && ctx) {
          setAccountsEnabled(Boolean(ctx.accountsEnabled));
        }
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (!ready) return null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-bg-primary text-text-primary">
      <BrowserManager accountsEnabled={accountsEnabled} />
    </div>
  );
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(<App />);
}
