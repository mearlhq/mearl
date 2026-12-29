import type { BrowserUiText, SelectedRequestUi } from '@mearl/preset/bundles';

export const requestUiLoginFixture: {
  url: string;
  title: BrowserUiText;
  requiredMessage: BrowserUiText;
  errorIncludes: string[];
} = {
  url: 'https://metadata.example.test/',
  title: {
    en: 'Login to Metadata service',
    zh_CN: '登录 Metadata service',
  },
  requiredMessage: {
    en: 'No access to Metadata service. Please log in via the popup and try again.',
    zh_CN: '无权访问 Metadata service，请在弹窗中登录后重试',
  },
  errorIncludes: [
    'please login to example-metadata',
    'unauthorized',
    '未授权',
    '无权访问',
    'not logged in',
    'html page instead of json',
  ],
};

export const requestUiFixture: SelectedRequestUi = {
  apiLink: {
    bundleId: 'fixture',
    revision: 'a'.repeat(64),
    settingRef: 'requestMetadataEnabled',
    url: 'https://metadata.example.test/max/mtop/detail/overview',
    query: { type: 'RPC' },
    apiParameter: 'rpcName',
    versionParameter: 'rpcVersion',
    title: {
      en: 'Click to view details in Metadata service',
      zh_CN: '点击跳转到 Metadata service 查看详情',
    },
  },
  fieldDecorators: [],
  detailSections: [
    {
      key: 'fixture:hsf',
      bundleId: 'fixture',
      revision: 'a'.repeat(64),
      id: 'hsf',
      hook: 'request.apiSchema.details',
      settingRef: 'requestMetadataEnabled',
      title: { en: 'View in HSF Console', zh_CN: '在 HSF 控制台查看' },
      toggleLabel: { en: 'HSF', zh_CN: 'HSF' },
      notFound: { en: 'HSF interface info not found', zh_CN: '未找到 HSF 接口信息' },
      auth: {
        authRef: 'metadata',
        requiredMessage: requestUiLoginFixture.requiredMessage,
        errorIncludes: requestUiLoginFixture.errorIncludes,
      },
    },
  ],
  actions: [],
  caseSaver: {
    bundleId: 'fixture',
    revision: 'a'.repeat(64),
    settingRef: 'requestCasesEnabled',
    listHook: 'request.example.save',
    saveHook: 'request.example.save',
  },
};
