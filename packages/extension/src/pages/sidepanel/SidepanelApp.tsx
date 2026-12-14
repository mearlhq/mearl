import { lazy, Suspense, useEffect, useState } from 'react';
import { getConfig, onConfigChange } from '../panel/utils/config';

const Popup = lazy(() =>
  import('../popup/Popup').then(module => ({
    default: module.Popup,
  })),
);

const SidepanelChat = lazy(() =>
  import('./SidepanelChat').then(module => ({
    default: module.SidepanelChat,
  })),
);

interface SidepanelAppProps {
  windowId: number | null;
}

function SidepanelFallback() {
  return <div className="w-screen h-screen bg-bg-primary" />;
}

export function SidepanelApp({ windowId }: SidepanelAppProps) {
  const [agentEnabled, setAgentEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    let agentConfigChanged = false;
    void getConfig().then(config => {
      if (active && !agentConfigChanged) setAgentEnabled(config.agentEnabled);
    });
    const unsubscribe = onConfigChange(changes => {
      if (changes.agentEnabled !== undefined) {
        agentConfigChanged = true;
        setAgentEnabled(changes.agentEnabled);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (agentEnabled === null) {
    return <SidepanelFallback />;
  }

  return (
    <Suspense fallback={<SidepanelFallback />}>
      {agentEnabled ? <SidepanelChat windowId={windowId} /> : <Popup isSidePanel />}
    </Suspense>
  );
}
