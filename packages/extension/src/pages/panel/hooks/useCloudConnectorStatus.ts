import { useEffect, useRef, useState } from 'react';
import { parseConnectorLaunchUrl } from '@mearl/cloud-types';
import { requestExtensionService } from '../../../shared/extensionServiceRequest';

export interface CloudConnectorState {
  connected: boolean;
  serverUrl: string | null;
  name: string | null;
  pid: number | null;
}

interface CloudConnectorItem {
  serverUrl: string;
  name?: string;
  pid: number;
}

interface CloudConnectorListResult {
  connectors?: CloudConnectorItem[];
}

const formatConnectorError = (error: unknown): string => {
  if (!error) return '';
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const CLOUD_CONNECTED_CACHE_KEY = 'mearl.cloudConnector.connected';

function readCachedCloudConnected(): boolean {
  try {
    return window.localStorage.getItem(CLOUD_CONNECTED_CACHE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeCachedCloudConnected(connected: boolean): void {
  try {
    window.localStorage.setItem(CLOUD_CONNECTED_CACHE_KEY, connected ? '1' : '0');
  } catch {
    // 忽略存储不可用
  }
}

export const useCloudConnectorStatus = (enabled = true) => {
  const [state, setState] = useState<CloudConnectorState>(() => ({
    connected: enabled && readCachedCloudConnected(),
    serverUrl: null,
    name: null,
    pid: null,
  }));
  const [loading, setLoading] = useState(false);
  const requestGenerationRef = useRef(0);
  const loadingRequestRef = useRef<number | null>(null);
  const enabledRef = useRef(enabled);

  if (enabledRef.current !== enabled) {
    enabledRef.current = enabled;
    requestGenerationRef.current += 1;
  }

  const beginRequest = () => {
    requestGenerationRef.current += 1;
    return requestGenerationRef.current;
  };

  const canApplyRequest = (generation: number) =>
    enabledRef.current && requestGenerationRef.current === generation;

  const applyConnectorList = (result?: CloudConnectorListResult | null, persist = true) => {
    if (result?.connectors && result.connectors.length > 0) {
      const connector = result.connectors[0];
      if (persist) writeCachedCloudConnected(true);
      setState({
        connected: true,
        serverUrl: connector.serverUrl,
        name: connector.name || null,
        pid: connector.pid,
      });
    } else {
      if (persist) writeCachedCloudConnected(false);
      setState({
        connected: false,
        serverUrl: null,
        name: null,
        pid: null,
      });
    }
  };

  const checkStatus = async () => {
    const generation = beginRequest();
    if (!enabled) {
      applyConnectorList(null, false);
      return;
    }
    try {
      const result = await requestExtensionService('list_cloud_connectors', {});
      if (canApplyRequest(generation)) applyConnectorList(result);
    } catch {
      if (canApplyRequest(generation)) applyConnectorList(null);
    }
  };

  useEffect(() => {
    if (!enabled) {
      applyConnectorList(null, false);
      loadingRequestRef.current = null;
      setLoading(false);
      return;
    }
    void checkStatus();
    const handleMessage = (message: any) => {
      if (message?.action === 'cloudConnectorStatusChanged' && enabledRef.current) {
        beginRequest();
        applyConnectorList(message.data);
      }
    };
    chrome.runtime.onMessage.addListener(handleMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleMessage);
    };
  }, [enabled]);

  const startConnector = async (
    input: string,
  ): Promise<{ success: boolean; error?: string; autostartUnavailable?: boolean }> => {
    if (!enabled) return { success: false, error: 'Agent service is disabled' };
    const generation = beginRequest();
    loadingRequestRef.current = generation;
    setLoading(true);
    try {
      const { serverUrl, autostart } = parseConnectorLaunchUrl(input);
      const result = await requestExtensionService('start_cloud_connector', {
        serverUrl,
        ...(autostart ? { autostart: true } : {}),
      });

      if (result?.success) {
        if (canApplyRequest(generation)) {
          setState({
            connected: true,
            serverUrl,
            name: typeof result.name === 'string' ? result.name : null,
            pid: result.pid || null,
          });
        }
        return {
          success: true,
          ...(autostart && result.autostartEnabled !== true ? { autostartUnavailable: true } : {}),
        };
      }

      return {
        success: false,
        error: formatConnectorError(result?.error) || 'Failed to start connector',
      };
    } catch (error) {
      return { success: false, error: formatConnectorError(error) };
    } finally {
      if (loadingRequestRef.current === generation) {
        loadingRequestRef.current = null;
        setLoading(false);
      }
    }
  };

  const stopConnector = async (
    serverUrl: string,
  ): Promise<{ success: boolean; error?: string }> => {
    if (!enabled) return { success: false, error: 'Agent service is disabled' };
    const generation = beginRequest();
    loadingRequestRef.current = generation;
    setLoading(true);
    try {
      const result = await requestExtensionService('stop_cloud_connector', { serverUrl });

      if (result?.success) {
        if (canApplyRequest(generation)) applyConnectorList(null);
        return { success: true };
      }

      return {
        success: false,
        error: formatConnectorError(result?.error) || 'Failed to stop connector',
      };
    } catch (error) {
      return { success: false, error: formatConnectorError(error) };
    } finally {
      if (loadingRequestRef.current === generation) {
        loadingRequestRef.current = null;
        setLoading(false);
      }
    }
  };

  return { state, loading, startConnector, stopConnector, checkStatus };
};
