export const OFFICIAL_NPM_REGISTRY = 'https://registry.npmjs.org/';

/** Use the public default for core packages unless the setup invocation specifies a registry. */
export function packageRegistryEnvironment(
  packageName: string,
  env: NodeJS.ProcessEnv,
  override?: string,
): NodeJS.ProcessEnv {
  const scope = packageName.split('/')[0];
  const registry = override ?? (scope === '@mearl' ? OFFICIAL_NPM_REGISTRY : undefined);
  if (!registry) return env;
  return {
    ...env,
    npm_config_registry: registry,
    NPM_CONFIG_REGISTRY: registry,
    BUN_CONFIG_REGISTRY: registry,
    ...(scope.startsWith('@') ? { [`npm_config_${scope}:registry`]: registry } : {}),
  };
}
