import { MEARL_NATIVE_HOST_NAMES } from '@mearl/client/native-host';
/**
 * Shared MCP Server constants
 */

// Response body size limit
export const DEFAULT_MAX_BODY_SIZE = 50000; // default max 50KB to avoid transferring too much data

// MCP response size thresholds
export const RESPONSE_SIZE_SMALL = 50 * 1024; // 50KB - small response, pretty-printed
export const RESPONSE_SIZE_MEDIUM = 200 * 1024; // 200KB - medium response, pretty-printed + hint
export const RESPONSE_SIZE_LARGE = 500 * 1024; // 500KB - large response, compact + hint
export const RESPONSE_SIZE_MAX = 1024 * 1024; // 1MB - oversized response, truncated + suggestions

// Native Messaging Host config
export const HOST_NAME = MEARL_NATIVE_HOST_NAMES.mcp;
export const DEFAULT_EXTENSION_ID = 'aoehhjnofngknnjefamjbplchbolghkm';
