import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const manifest = require('../package.json') as { version: string; engines: { node: string } };
export const SETUP_VERSION = manifest.version;
export const SETUP_NODE_RANGE = manifest.engines.node;

export const SETUP_COMMAND = `npx @mearl/setup${SETUP_VERSION.includes('-beta.') ? '@beta' : ''}`;
