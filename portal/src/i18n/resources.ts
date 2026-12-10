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
  sidebar: {
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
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
  sidebar: {
    collapse: "收起侧边栏",
    expand: "展开侧边栏",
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
