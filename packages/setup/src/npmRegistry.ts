export const OFFICIAL_NPM_REGISTRY = 'https://registry.npmjs.org/';

/** Keep scoped user configuration ahead of a package manager's default registry. */
export function packageRegistryEnvironment(
  packageName: string,
  env: NodeJS.ProcessEnv,
  defaultRegistry?: string,
): NodeJS.ProcessEnv {
  const scope = packageName.split('/')[0];
  const scopedKey = `npm_config_${scope}:registry`;
  const publicOverride = scope === '@mearl' ? env.MEARL_SETUP_PUBLIC_REGISTRY : undefined;
  const explicitOverride = publicOverride ?? env.MEARL_SETUP_REGISTRY;
  const registry =
    explicitOverride ??
    (scope === '@mearl'
      ? (env[scopedKey] ?? defaultRegistry ?? OFFICIAL_NPM_REGISTRY)
      : defaultRegistry);
  if (!registry) return env;
  return {
    ...env,
    npm_config_registry: registry,
    NPM_CONFIG_REGISTRY: registry,
    BUN_CONFIG_REGISTRY: registry,
    ...(explicitOverride && scope.startsWith('@') ? { [scopedKey]: explicitOverride } : {}),
  };
}
