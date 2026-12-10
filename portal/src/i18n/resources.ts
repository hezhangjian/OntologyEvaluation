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
