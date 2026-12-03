import { describe, expect, it } from 'vitest';
import { OFFICIAL_NPM_REGISTRY, packageRegistryEnvironment } from '../npmRegistry.js';

describe('package registry selection', () => {
  it('uses the public registry for core packages', () => {
    expect(packageRegistryEnvironment('@mearl/client', { custom: 'kept' })).toEqual({
      custom: 'kept',
      npm_config_registry: OFFICIAL_NPM_REGISTRY,
      NPM_CONFIG_REGISTRY: OFFICIAL_NPM_REGISTRY,
      BUN_CONFIG_REGISTRY: OFFICIAL_NPM_REGISTRY,
    });
  });
  it('uses the user-configured Mearl scope for core packages without changing other scopes', () => {
    const mirror = 'https://mirror.example/';
    const env = {
      npm_config_registry: 'https://packages.example/',
      'npm_config_@mearl:registry': mirror,
    };
    expect(packageRegistryEnvironment('@mearl/client', env)).toMatchObject({
      npm_config_registry: mirror,
      'npm_config_@mearl:registry': mirror,
    });
    expect(packageRegistryEnvironment('@example/other', env)).toBe(env);
    const override = 'https://override.example/';
    expect(packageRegistryEnvironment('@mearl/client', env, override)).toMatchObject({
      npm_config_registry: mirror,
    });
    const explicitEnv = { ...env, MEARL_SETUP_REGISTRY: override };
    expect(packageRegistryEnvironment('@mearl/client', explicitEnv, override)).toMatchObject({
      npm_config_registry: override,
      'npm_config_@mearl:registry': override,
    });
  });
  it.each(['@example/provider', 'skills', '@mearl-other/client'])(
    'retains caller scope configuration for %s',
    name => {
      const env = { npm_config_registry: 'https://registry.example.com/' };
      expect(packageRegistryEnvironment(name, env)).toBe(env);
    },
  );
  it('applies the public registry override to Mearl packages only', () => {
    const other = 'https://unified.example/';
    const publicRegistry = 'https://public.example/';
    const env = {
      'npm_config_@ali:registry': 'https://old.example/',
      'npm_config_@mearl:registry': 'https://old-public.example/',
      MEARL_SETUP_REGISTRY: other,
      MEARL_SETUP_PUBLIC_REGISTRY: publicRegistry,
    };
    expect(packageRegistryEnvironment('@mearl/client', env)).toMatchObject({
      npm_config_registry: publicRegistry,
      'npm_config_@mearl:registry': publicRegistry,
    });
    expect(packageRegistryEnvironment('@ali/provider', env)).toMatchObject({
      npm_config_registry: other,
      'npm_config_@ali:registry': other,
    });
  });
});
