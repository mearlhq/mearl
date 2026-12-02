export const screenshots = {
  agentChart: {
    url: 'https://img.alicdn.com/imgextra/i2/O1CN01W4sZF1srJtF3KRnA_!!6000000006097-49-tps-1640-764.webp',
    width: 1640,
    height: 764,
    en: 'Codex grouped the visible Hacker News headlines and returned a topic chart in the Popup conversation.',
    'zh-CN': 'Codex 汇总了 Hacker News 当前页面的标题，并在 Popup 对话里展示话题分布。',
  },
  ordersResponse: {
    url: 'https://img.alicdn.com/imgextra/i1/O1CN01J7Bl80WB7RC3eacC_!!6000000005663-49-tps-1800-1080.webp',
    width: 1800,
    height: 1080,
    en: 'In the Mearl panel, the Response tab shows the three orders returned by GET /api/orders. The phone preview shows the same orders.',
    'zh-CN':
      'Mearl 调试面板的 Response 标签页显示 GET /api/orders 返回的 3 条订单，左侧手机预览也显示了这 3 条。',
  },
  ordersMock: {
    url: 'https://img.alicdn.com/imgextra/i2/O1CN011V7jfyamdJG3eacC_!!6000000003764-49-tps-1800-1080.webp',
    width: 1800,
    height: 1080,
    en: 'After the mock returns an empty orders array and total: 0, refreshing the page changes the phone preview to zero orders.',
    'zh-CN': 'Mock 将响应改为空数组和 total: 0，刷新后，手机预览里的订单数量变成了 0。',
  },
  phoneEmulation: {
    url: 'https://img.alicdn.com/imgextra/i3/O1CN01cxjj3akx9OC1AVks_!!6000000002338-49-tps-576-1110.webp',
    width: 576,
    height: 1110,
    en: 'The sample order list in the iPhone 17 Pro preset. The device frame includes the status bar and a mobile viewport.',
    'zh-CN': '在 iPhone 17 Pro 预设下打开示例订单列表，可以同时核对手机外壳、状态栏和移动端布局。',
  },
} as const;

export type Screenshot = keyof typeof screenshots;
