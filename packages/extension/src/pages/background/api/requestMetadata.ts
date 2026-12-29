import { invokeBrowserCapability } from '../browserCapabilities';
import { isExternalServiceEnabled } from '../externalServices';
import { browserRequestUiSelection } from '../browserRequestUiState';

export async function fetchApiSchema(data: {
  api: string;
  version?: string;
  fields?: ('schema' | 'hsf')[];
}): Promise<any> {
  if (!data.api || typeof data.api !== 'string' || !data.api.trim())
    throw new Error('Invalid api: api must be a non-empty string');
  const { primaryDetail, selected, settingKey } = await browserRequestUiSelection();
  const provider = primaryDetail ?? selected?.apiLink;
  if (!provider) throw new Error('CAPABILITY_NOT_INSTALLED');
  if (settingKey && !(await isExternalServiceEnabled(settingKey)))
    throw new Error('REQUEST_METADATA_DISABLED');
  const result = await invokeBrowserCapability('request.apiSchema', data, {
    bundleId: provider.bundleId,
    revision: provider.revision,
  });
  if (!result.available) throw new Error('CAPABILITY_NOT_INSTALLED');
  return result.value;
}
