// Generated from design-system/agent-themes.json. Do not edit by hand.
export const DEFAULT_AGENT_THEME_ID = "terminal-dark";
export const AGENT_STYLE_OPTIONS = {
  "messageStyle": [
    {
      "value": "theme",
      "label": "跟随主题"
    },
    {
      "value": "flat",
      "label": "终端平铺"
    },
    {
      "value": "bubble",
      "label": "对话气泡"
    },
    {
      "value": "card",
      "label": "柔和卡片"
    }
  ],
  "composerStyle": [
    {
      "value": "theme",
      "label": "跟随主题"
    },
    {
      "value": "docked",
      "label": "停靠底栏"
    },
    {
      "value": "floating",
      "label": "悬浮卡片"
    },
    {
      "value": "minimal",
      "label": "极简描边"
    }
  ],
  "density": [
    {
      "value": "theme",
      "label": "跟随主题"
    },
    {
      "value": "compact",
      "label": "紧凑"
    },
    {
      "value": "standard",
      "label": "标准"
    },
    {
      "value": "comfortable",
      "label": "宽松"
    }
  ]
};
export const AGENT_COMPONENT_PRESETS = {
  "terminal": {
    "label": "终端",
    "messageStyle": "flat",
    "composerStyle": "docked",
    "density": "compact"
  },
  "heroui": {
    "label": "HeroUI",
    "messageStyle": "bubble",
    "composerStyle": "floating",
    "density": "comfortable"
  },
  "editorial": {
    "label": "阅读",
    "messageStyle": "card",
    "composerStyle": "floating",
    "density": "comfortable"
  },
  "crisp": {
    "label": "极简",
    "messageStyle": "card",
    "composerStyle": "minimal",
    "density": "standard"
  }
};
export const AGENT_THEMES = [
  {
    "id": "prota-light",
    "name": "素白终端",
    "appearance": "light",
    "componentPreset": "terminal",
    "atmosphere": "radial"
  },
  {
    "id": "heroui-light",
    "name": "HeroUI 浅白",
    "appearance": "light",
    "componentPreset": "heroui",
    "atmosphere": "none"
  },
  {
    "id": "paper-warm",
    "name": "暖纸阅读",
    "appearance": "light",
    "componentPreset": "editorial",
    "atmosphere": "none"
  },
  {
    "id": "mouve-light",
    "name": "极简灰白",
    "appearance": "light",
    "componentPreset": "crisp",
    "atmosphere": "none"
  },
  {
    "id": "terminal-dark",
    "name": "深空终端",
    "appearance": "dark",
    "componentPreset": "terminal",
    "atmosphere": "radial"
  },
  {
    "id": "heroui-dark",
    "name": "HeroUI 暗黑",
    "appearance": "dark",
    "componentPreset": "heroui",
    "atmosphere": "none"
  },
  {
    "id": "mouve-dark",
    "name": "极简炭黑",
    "appearance": "dark",
    "componentPreset": "crisp",
    "atmosphere": "none"
  },
  {
    "id": "midnight-indigo",
    "name": "静谧午夜",
    "appearance": "dark",
    "componentPreset": "editorial",
    "atmosphere": "radial"
  }
];
