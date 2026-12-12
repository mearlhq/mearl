export const screenshots = {
  ordersResponse: {
    file: 'orders-response.webp',
    width: 1800,
    height: 1080,
    en: 'In the Mearl panel, the Response tab shows the three orders returned by GET /api/orders. The phone preview shows the same orders.',
    'zh-CN':
      'Mearl 调试面板的 Response 标签页显示 GET /api/orders 返回的 3 条订单，左侧手机预览也显示了这 3 条。',
  },
  ordersMock: {
    file: 'orders-mock.webp',
    width: 1800,
    height: 1080,
    en: 'After the mock returns an empty orders array and total: 0, refreshing the page changes the phone preview to zero orders.',
    'zh-CN': 'Mock 将响应改为空数组和 total: 0，刷新后，手机预览里的订单数量变成了 0。',
  },
  phoneEmulation: {
    file: 'phone-emulation.webp',
    width: 576,
    height: 1110,
    en: 'The sample order list in the iPhone 17 Pro preset. The device frame includes the status bar and a mobile viewport.',
    'zh-CN': '在 iPhone 17 Pro 预设下打开示例订单列表，可以同时核对手机外壳、状态栏和移动端布局。',
  },
} as const;

export type Screenshot = keyof typeof screenshots;
