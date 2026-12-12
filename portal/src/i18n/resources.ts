export type LocaleResource<T> = {
  -readonly [Key in keyof T]: T[Key] extends string ? string : LocaleResource<T[Key]>;
};

export const enUS = {
  header: {
    breadcrumbLabel: "Breadcrumb",
    overview: "Overview",
  },
  language: {
    english: "EN",
    switchToChinese: "Switch to Chinese",
    switchToEnglish: "Switch to English",
    zhCNShort: "中文",
  },
  nav: {
    datasets: "Datasets",
    evaluations: "Evaluations",
    platforms: "Platforms",
    reports: "Reports",
  },
  sidebar: {
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
    navLabel: "Primary navigation",
  },
  settings: {
    categoriesLabel: "Settings categories",
    llm: {
      apiKeyClearedHint: "Stored API key will be removed when saved.",
      apiKeyConfigured: "Configured",
      apiKeyKeepPlaceholder: "Leave blank to keep the current API key",
      apiKeyLabel: "API Key",
      apiKeyPlaceholder: "Enter API key",
      baseUrlLabel: "Base URL",
      baseUrlRequired: "Please enter a valid HTTP or HTTPS Base URL.",
      clearApiKey: "Clear key",
      description:
        "Configure the default large language model used for ontology evaluation.",
      hideApiKey: "Hide API key",
      loadError: "Failed to load LLM settings. Please ensure the server is running.",
      loading: "Loading settings...",
      modelLabel: "Model",
      modelRequired: "Please enter a model name.",
      parametersTitle: "Model Parameters",
      providerLabel: "Provider",
      providers: {
        anthropic: "Anthropic",
        gemini: "Google Gemini",
        openai: "OpenAI",
        "openai-compatible": "OpenAI-Compatible",
      },
      reset: "Reset",
      retry: "Retry",
      save: "Save Changes",
      saveError: "Failed to save LLM settings.",
      saveSuccess: "LLM settings saved.",
      saving: "Saving...",
      showApiKey: "Show API key",
      tabLabel: "LLM",
      temperatureInvalid: "Temperature must be a number between 0 and 2.",
      temperatureLabel: "Temperature",
      timeoutInvalid: "Timeout must be an integer between 1 and 600 seconds.",
      timeoutLabel: "Timeout (s)",
      title: "LLM Configuration",
      undoClearApiKey: "Keep existing key",
    },
    title: "System Settings",
  },
  theme: {
    dark: "Dark mode",
    groupLabel: "Theme mode",
    light: "Light mode",
    system: "System mode",
  },
} as const;

export const zhCN: LocaleResource<typeof enUS> = {
  header: {
    breadcrumbLabel: "面包屑导航",
    overview: "概览",
  },
  language: {
    english: "EN",
    switchToChinese: "切换为中文",
    switchToEnglish: "切换为英文",
    zhCNShort: "中文",
  },
  nav: {
    datasets: "数据集",
    evaluations: "评测",
    platforms: "平台",
    reports: "报告",
  },
  sidebar: {
    collapse: "收起侧边栏",
    expand: "展开侧边栏",
    navLabel: "主导航",
  },
  settings: {
    categoriesLabel: "设置分类",
    llm: {
      apiKeyClearedHint: "保存后将清除已配置的 API Key。",
      apiKeyConfigured: "已配置",
      apiKeyKeepPlaceholder: "留空以保持当前 API Key 不变",
      apiKeyLabel: "API Key",
      apiKeyPlaceholder: "输入 API Key",
      baseUrlLabel: "Base URL",
      baseUrlRequired: "请输入有效的 HTTP 或 HTTPS Base URL。",
      clearApiKey: "清除密钥",
      description: "配置用于本体评测的默认大模型服务与调用参数。",
      hideApiKey: "隐藏 API Key",
      loadError: "加载大模型配置失败，请确认后端服务已启动。",
      loading: "正在加载配置...",
      modelLabel: "模型名称",
      modelRequired: "请输入模型名称。",
      parametersTitle: "模型参数",
      providerLabel: "服务商 / 协议",
      providers: {
        anthropic: "Anthropic",
        gemini: "Google Gemini",
        openai: "OpenAI",
        "openai-compatible": "OpenAI 兼容",
      },
      reset: "重置",
      retry: "重试",
      save: "保存配置",
      saveError: "保存大模型配置失败。",
      saveSuccess: "大模型配置已保存。",
      saving: "保存中...",
      showApiKey: "显示 API Key",
      tabLabel: "大模型",
      temperatureInvalid: "Temperature 需为 0 到 2 之间的数字。",
      temperatureLabel: "Temperature",
      timeoutInvalid: "超时时间需为 1 到 600 之间的整数（秒）。",
      timeoutLabel: "超时时间（秒）",
      title: "大模型配置",
      undoClearApiKey: "保留原密钥",
    },
    title: "系统设置",
  },
  theme: {
    dark: "夜间模式",
    groupLabel: "主题模式",
    light: "日间模式",
    system: "系统模式",
  },
};

export const resources = {
  "en-US": {
    translation: enUS,
  },
  "zh-CN": {
    translation: zhCN,
  },
} as const;
