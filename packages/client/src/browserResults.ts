import { type CloudConnectorInfo } from '@mearl/cloud-types';
import {
  type BrowserListResult as BrowserListProtocolResult,
  type ControlSessionInfo,
  type BrowserSource,
} from '@mearl/browser-core';
import { BrowserRoutes, type BrowserSelectorCandidate } from './browserRoutes.js';
import { encodeBrowserTarget, type BrowserTarget } from './browserTarget.js';

export interface BrowserRecord extends BrowserSelectorCandidate {
  source: BrowserSource;
  [key: string]: any;
}

export interface BrowserListResult extends Omit<BrowserListProtocolResult, 'browsers'> {
  browsers: BrowserRecord[];
}

function omitTransientBrowserSecrets(browser: Record<string, any>): Record<string, any> {
  const { originalBrowserId: _rawId, originalName: _rawName, ...safeBrowser } = browser;
  for (const key of Object.keys(safeBrowser)) {
    if (/accessUrl$/i.test(key)) delete safeBrowser[key];
  }
  return safeBrowser;
}

export interface ControlSessionTarget {
  browser: string;
  id: string;
  transport: 'extension' | 'cdp' | 'provider';
}

function browserTarget(browser: string, source: BrowserSource): BrowserTarget {
  return { browser, ...(source.connectorId ? { connector: source.connectorId } : {}) };
}

function decorateBrowser(
  browser: Record<string, any>,
  source: BrowserSource,
  routes: BrowserRoutes,
): BrowserRecord {
  const safeBrowser = omitTransientBrowserSecrets(browser);
  return {
    ...safeBrowser,
    browserId: routes.remember(browserTarget(String(browser.browserId), source)),
    name: String(browser.name),
    status: typeof browser.status === 'string' ? browser.status : 'disconnected',
    source,
  };
}

export class BrowserResults {
  constructor(
    private readonly routes: BrowserRoutes,
    private readonly controlSessions: Map<string, ControlSessionTarget>,
  ) {}

  decorateListing(result: any, source: BrowserSource): BrowserListResult {
    const rawBrowsers: Record<string, any>[] = Array.isArray(result?.browsers)
      ? result.browsers
      : [];
    const browsers = rawBrowsers.map(browser => decorateBrowser(browser, source, this.routes));
    // Cloud connectors can upgrade independently of the client.
    const listedProviders: BrowserListResult['providers'] =
      result?.providers ?? result?.installedProviders;
    const providers = Array.isArray(listedProviders)
      ? listedProviders.map(provider => ({ ...provider, source }))
      : [];
    const resultWarnings = Array.isArray(result?.warnings)
      ? result.warnings.filter((warning: unknown): warning is string => typeof warning === 'string')
      : [];
    return {
      defaultBrowserId:
        typeof result?.defaultBrowserId === 'string'
          ? this.routes.remember(browserTarget(result.defaultBrowserId, source))
          : null,
      browsers,
      ...(providers.length ? { providers } : {}),
      ...(result?.providerDefinition ? { providerDefinition: result.providerDefinition } : {}),
      ...(result?.discovery ? { discovery: result.discovery } : {}),
      ...(resultWarnings.length > 0 ? { warnings: resultWarnings } : {}),
    };
  }

  decorateConnectorListing(listing: any, connector: CloudConnectorInfo): BrowserListResult {
    const result = this.decorateListing(listing, {
      kind: 'remote',
      connectorId: connector.connectorId,
      connectorName: connector.name,
    });
    if (result.browsers.length && !connector.pinnedBrowserTargets)
      result.warnings = [
        ...(result.warnings ?? []),
        `${connector.name}: Update Cloud Server and Cloud Connector to use short browser IDs.`,
      ];
    return result;
  }

  decorateActionResult(action: string, result: any, source: BrowserSource): any {
    if (result?.session?.sessionId) {
      const target = browserTarget(result.session.browserId, source);
      const route = encodeBrowserTarget(target);
      if (action !== '__control_session_resolve') {
        this.controlSessions.set(result.session.sessionId, {
          browser: route,
          id: result.session.sessionId,
          transport: result.session.transport,
        });
      }
      result = {
        ...result,
        session: {
          ...result.session,
          browserId: action === '__control_session_resolve' ? route : this.routes.remember(target),
        },
      };
    }
    if (
      typeof result?.browserId === 'string' &&
      (action.startsWith('__artifact_') || action === 'page_record')
    ) {
      result = {
        ...result,
        browserId: this.routes.remember(browserTarget(result.browserId, source)),
      };
    }
    const artifactKey = action === 'page_record' ? 'recording' : 'download';
    const artifact = result?.[artifactKey];
    if (artifact?.browserId)
      result = {
        ...result,
        [artifactKey]: {
          ...artifact,
          browserId: this.routes.remember(browserTarget(artifact.browserId, source)),
        },
      };
    if (action === 'session_list' && Array.isArray(result?.sessions)) {
      return {
        ...result,
        sessions: result.sessions.map((session: ControlSessionInfo) => ({
          ...session,
          browserId: this.routes.remember(browserTarget(session.browserId, source)),
        })),
      };
    }
    if (action !== 'browser_manage' || typeof result?.browserId !== 'string') return result;
    return typeof result.name === 'string'
      ? decorateBrowser(result, source, this.routes)
      : {
          ...result,
          browserId: this.routes.remember(browserTarget(result.browserId, source)),
        };
  }
}
