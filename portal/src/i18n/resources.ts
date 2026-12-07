export type LocaleResource<T> = {
  -readonly [Key in keyof T]: T[Key] extends string ? string : LocaleResource<T[Key]>;
};

export const enUS = {} as const;

export const zhCN: LocaleResource<typeof enUS> = {};

export const resources = {
  "en-US": {
    translation: enUS,
  },
  "zh-CN": {
    translation: zhCN,
  },
} as const;
