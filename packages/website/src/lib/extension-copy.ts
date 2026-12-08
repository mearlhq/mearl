export const extensionCopy = {
  en: {
    integrationTitle: 'Use Mearl for browser tasks',
    integrationEntry:
      'Give an agent page snapshots, browser actions, and request data in your current tabs.',
    integrationText:
      'Through Skills, MCP, or the Mearl CLI, an agent can read page snapshots, click and type, and inspect requests and console logs. For example, ask the agent to reproduce a failed refresh in a signed-in orders tab and compare the page message with the network response.',
    integrationSetup:
      'Install the extension and start the local Mearl service. In the extension, confirm that Agent Integration shows a connection.',
    devtoolsTitle: 'Debug pages in DevTools',
    devtoolsEntry:
      'Inspect responses and errors in the Mearl panel, then replay or mock requests as needed.',
    devtoolsText:
      'If refreshing an order list leaves it blank, reproduce the problem in the Mearl DevTools panel. Compare the network response with console errors from the same attempt to find where it failed.',
    devtoolsSteps: [
      'Inspect the request status and response body, then check console errors from the same attempt.',
      'Replay the request to check whether the endpoint still returns the same result.',
      'Mock an empty response or an error and repeat the action to verify how the page handles it.',
    ],
    chatTitle: 'Work with a page in Agent Chat',
    chatText:
      'Use Agent Chat to summarize a list or chart the results. Continue in the side panel when you want to point to an element or annotate part of the page.',
    toolsTitle: 'Find quick tools in the Toolbox',
    toolsText:
      'Open Mearl from the Chrome toolbar to format JSON and URLs, configure request rules, install tools from Skill plugins, or view and launch installed external Providers in Browser Manager.',
  },
  'zh-CN': {
    integrationTitle: '用 Mearl 完成网页任务',
    integrationEntry: '让 Agent 在当前标签页读取内容、操作界面和查看请求。',
    integrationText:
      'Agent 可以通过 Skills、MCP 或 Mearl CLI 读取网页快照、点击和输入，并查询网络请求与控制台日志。例如，让 Agent 在已登录的订单页复现刷新失败，再对照页面提示和接口响应查找原因。',
    integrationSetup: '安装扩展并启动 Mearl 本机服务，在扩展的「Agent 集成」里确认已连接。',
    devtoolsTitle: '在 DevTools 中调试网页',
    devtoolsEntry: '在 Mearl 调试面板里查看响应和错误，按需重放请求或 Mock。',
    devtoolsText:
      '如果订单列表刷新后变空白，可以在 Mearl 的 DevTools 面板复现一次，对照同一次操作的网络响应和控制台错误，看看问题出在接口还是页面渲染。',
    devtoolsSteps: [
      '查看该请求的状态和响应正文，再对照这次操作触发的控制台错误。',
      '重放请求，确认接口是否仍返回同样的结果。',
      '用 Mock 模拟空响应或错误，再点一次刷新，验证页面的处理逻辑。',
    ],
    chatTitle: '用 Agent 对话分析网页',
    chatText:
      '在 Agent 对话里汇总网页列表，或把结果做成图表。需要指给 Agent 看具体元素，或给页面添加批注时，可以在侧边栏继续。',
    toolsTitle: '在工具箱使用常用工具',
    toolsText:
      '从 Chrome 工具栏打开 Mearl，可以格式化 JSON 和网址、设置请求规则、安装 Skill 插件提供的工具，或在浏览器管理器中查看和启动已安装的外部 Provider。',
  },
};
