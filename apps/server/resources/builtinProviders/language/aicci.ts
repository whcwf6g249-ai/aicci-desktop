const rules = [
  {
    type: "input",
    field: "apiKey" as const,
    title: "API Key",
    value: "",
    props: { type: "password", showPassword: true, autocomplete: "off" },
  },
];

export default {
  id: "aicci" as const,
  label: "AICCI",
  icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJnIiB4MT0iMCIgeTE9IjAiIHgyPSIxIiB5Mj0iMSI+PHN0b3Agb2Zmc2V0PSIwIiBzdG9wLWNvbG9yPSIjNmQ1ZWZjIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjMDBjOGZmIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9InVybCgjZykiLz48cGF0aCBkPSJNMTggNDQgMzIgMThsMTQgMjZoLTcuNGwtNi42LTEyLjZMMjUuNCA0NFoiIGZpbGw9IiNmZmYiLz48L3N2Zz4=",
  version: "2.0.1",
  apiUrl: "https://api.lolol1010.icu/v1",
  protocol: "openai-completions",
  readme: "AICCI 提供 OpenAI 兼容的文字与多模态对话接口，Base URL 为 https://api.lolol1010.icu/v1，使用控制台创建的 API Key 鉴权。",
  rules,
  models:   [
  {
    "id": "claude-fable-5",
    "label": "claude-fable-5",
    "type": "text"
  },
  {
    "id": "claude-fable-5-1",
    "label": "claude-fable-5-1",
    "type": "text"
  },
  {
    "id": "claude-fable-5-2",
    "label": "claude-fable-5-2",
    "type": "text"
  },
  {
    "id": "claude-opus-5-5",
    "label": "claude-opus-5-5",
    "type": "text"
  },
  {
    "id": "deepseek-v4-flash",
    "label": "deepseek-v4-flash",
    "type": "text"
  },
  {
    "id": "deepseek-v4.1-flash",
    "label": "deepseek-v4.1-flash",
    "type": "text"
  },
  {
    "id": "gemini-4-argon",
    "label": "gemini-4-argon",
    "type": "text"
  },
  {
    "id": "gemini-4-carbon",
    "label": "gemini-4-carbon",
    "type": "text"
  },
  {
    "id": "gemini-4-hydrogen",
    "label": "gemini-4-hydrogen",
    "type": "text"
  },
  {
    "id": "gemini-4-neon",
    "label": "gemini-4-neon",
    "type": "text"
  },
  {
    "id": "glm-5.3",
    "label": "glm-5.3",
    "type": "text"
  },
  {
    "id": "gpt-5.6-sol",
    "label": "gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "gpt-6-astra",
    "label": "gpt-6-astra",
    "type": "text"
  },
  {
    "id": "gpt-6-sol",
    "label": "gpt-6-sol",
    "type": "text"
  },
  {
    "id": "gpt-6.1-sol",
    "label": "gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "gpt-6.2-astra",
    "label": "gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "gpt-6.2-sol",
    "label": "gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "grok-4.7",
    "label": "grok-4.7",
    "type": "text"
  },
  {
    "id": "kimi-k3",
    "label": "kimi-k3",
    "type": "text"
  },
  {
    "id": "ak-claude-haiku-4-5",
    "label": "ak-claude-haiku-4-5",
    "type": "text"
  },
  {
    "id": "ak-claude-haiku-4-5-20251001",
    "label": "ak-claude-haiku-4-5-20251001",
    "type": "text"
  },
  {
    "id": "ak-claude-opus-4-6",
    "label": "ak-claude-opus-4-6",
    "type": "text"
  },
  {
    "id": "ak-claude-opus-4-7",
    "label": "ak-claude-opus-4-7",
    "type": "text"
  },
  {
    "id": "ak-claude-opus-4-8",
    "label": "ak-claude-opus-4-8",
    "type": "text"
  },
  {
    "id": "ak-claude-opus-5",
    "label": "ak-claude-opus-5",
    "type": "text"
  },
  {
    "id": "ak-claude-opus-5-5",
    "label": "ak-claude-opus-5-5",
    "type": "text"
  },
  {
    "id": "ak-claude-sonnet-4-5",
    "label": "ak-claude-sonnet-4-5",
    "type": "text"
  },
  {
    "id": "ak-claude-sonnet-4-6",
    "label": "ak-claude-sonnet-4-6",
    "type": "text"
  },
  {
    "id": "ak-claude-sonnet-5",
    "label": "ak-claude-sonnet-5",
    "type": "text"
  },
  {
    "id": "ak-claude-sonnet-5-5",
    "label": "ak-claude-sonnet-5-5",
    "type": "text"
  },
  {
    "id": "ak-cx01-gpt-5.6-sol",
    "label": "ak-cx01-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-cx01-gpt-5.6-terra",
    "label": "ak-cx01-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-cx01-gpt-6-astra",
    "label": "ak-cx01-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-cx01-gpt-6-sol",
    "label": "ak-cx01-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-cx01-gpt-6.1-sol",
    "label": "ak-cx01-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-deepseek-v4-pro",
    "label": "ak-deepseek-v4-pro",
    "type": "text"
  },
  {
    "id": "ak-deepseek-v4.1-flash",
    "label": "ak-deepseek-v4.1-flash",
    "type": "text"
  },
  {
    "id": "ak-eco-codex-auto-review",
    "label": "ak-eco-codex-auto-review",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-5.6-sol",
    "label": "ak-eco-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-5.6-terra",
    "label": "ak-eco-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6-astra",
    "label": "ak-eco-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6-luna",
    "label": "ak-eco-gpt-6-luna",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6-sol",
    "label": "ak-eco-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6.1-sol",
    "label": "ak-eco-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6.1-terra",
    "label": "ak-eco-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6.2-astra",
    "label": "ak-eco-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-eco-gpt-6.2-sol",
    "label": "ak-eco-gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "ak-ent-codex-auto-review",
    "label": "ak-ent-codex-auto-review",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-5.6-sol",
    "label": "ak-ent-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-5.6-terra",
    "label": "ak-ent-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6-astra",
    "label": "ak-ent-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6-luna",
    "label": "ak-ent-gpt-6-luna",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6-sol",
    "label": "ak-ent-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6.1-sol",
    "label": "ak-ent-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6.1-terra",
    "label": "ak-ent-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6.2-astra",
    "label": "ak-ent-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-ent-gpt-6.2-sol",
    "label": "ak-ent-gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "ak-glm-5.1",
    "label": "ak-glm-5.1",
    "type": "text"
  },
  {
    "id": "ak-glm-5.2",
    "label": "ak-glm-5.2",
    "type": "text"
  },
  {
    "id": "ak-glm-5.3",
    "label": "ak-glm-5.3",
    "type": "text"
  },
  {
    "id": "ak-glm-5.3-flash",
    "label": "ak-glm-5.3-flash",
    "type": "text"
  },
  {
    "id": "ak-glm-5v-turbo",
    "label": "ak-glm-5v-turbo",
    "type": "text"
  },
  {
    "id": "ak-gpt-5.5",
    "label": "ak-gpt-5.5",
    "type": "text"
  },
  {
    "id": "ak-gpt-5.6-luna",
    "label": "ak-gpt-5.6-luna",
    "type": "text"
  },
  {
    "id": "ak-gpt-5.6-sol",
    "label": "ak-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-gpt-5.6-terra",
    "label": "ak-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-gpt-6-astra",
    "label": "ak-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-gpt-6-luna",
    "label": "ak-gpt-6-luna",
    "type": "text"
  },
  {
    "id": "ak-gpt-6-sol",
    "label": "ak-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-gpt-6.1-sol",
    "label": "ak-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-gpt-6.1-terra",
    "label": "ak-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-gpt-6.2-astra",
    "label": "ak-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-gpt-6.2-sol",
    "label": "ak-gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "ak-grok-4.5",
    "label": "ak-grok-4.5",
    "type": "text"
  },
  {
    "id": "ak-grok-4.6",
    "label": "ak-grok-4.6",
    "type": "text"
  },
  {
    "id": "ak-grok-4.7",
    "label": "ak-grok-4.7",
    "type": "text"
  },
  {
    "id": "ak-kimi-k3",
    "label": "ak-kimi-k3",
    "type": "text"
  },
  {
    "id": "ak-kimi-k3.1-pro",
    "label": "ak-kimi-k3.1-pro",
    "type": "text"
  },
  {
    "id": "ak-max-claude-fable-5",
    "label": "ak-max-claude-fable-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-fable-5-1",
    "label": "ak-max-claude-fable-5-1",
    "type": "text"
  },
  {
    "id": "ak-max-claude-fable-5-2",
    "label": "ak-max-claude-fable-5-2",
    "type": "text"
  },
  {
    "id": "ak-max-claude-haiku-4-5",
    "label": "ak-max-claude-haiku-4-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-haiku-4-5-20251001",
    "label": "ak-max-claude-haiku-4-5-20251001",
    "type": "text"
  },
  {
    "id": "ak-max-claude-haiku-5-5",
    "label": "ak-max-claude-haiku-5-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-haiku-5.5",
    "label": "ak-max-claude-haiku-5.5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-5",
    "label": "ak-max-claude-opus-4-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-5-20251101",
    "label": "ak-max-claude-opus-4-5-20251101",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-6",
    "label": "ak-max-claude-opus-4-6",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-6-thinking",
    "label": "ak-max-claude-opus-4-6-thinking",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-7",
    "label": "ak-max-claude-opus-4-7",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4-8",
    "label": "ak-max-claude-opus-4-8",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-4.8",
    "label": "ak-max-claude-opus-4.8",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-5",
    "label": "ak-max-claude-opus-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-5-5",
    "label": "ak-max-claude-opus-5-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-opus-5.5",
    "label": "ak-max-claude-opus-5.5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-4-5",
    "label": "ak-max-claude-sonnet-4-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-4-6",
    "label": "ak-max-claude-sonnet-4-6",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-4-6-thinking",
    "label": "ak-max-claude-sonnet-4-6-thinking",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-4.5",
    "label": "ak-max-claude-sonnet-4.5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-4.6",
    "label": "ak-max-claude-sonnet-4.6",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-5",
    "label": "ak-max-claude-sonnet-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-5-5",
    "label": "ak-max-claude-sonnet-5-5",
    "type": "text"
  },
  {
    "id": "ak-max-claude-sonnet-5.5",
    "label": "ak-max-claude-sonnet-5.5",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-5.6-sol",
    "label": "ak-plus-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-5.6-terra",
    "label": "ak-plus-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6-astra",
    "label": "ak-plus-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6-sol",
    "label": "ak-plus-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6.1-sol",
    "label": "ak-plus-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6.1-terra",
    "label": "ak-plus-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6.2-astra",
    "label": "ak-plus-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-plus-gpt-6.2-sol",
    "label": "ak-plus-gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "ak-pro-codex-auto-review",
    "label": "ak-pro-codex-auto-review",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-5.6-sol",
    "label": "ak-pro-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-5.6-terra",
    "label": "ak-pro-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6-astra",
    "label": "ak-pro-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6-luna",
    "label": "ak-pro-gpt-6-luna",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6-sol",
    "label": "ak-pro-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6.1-sol",
    "label": "ak-pro-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6.1-terra",
    "label": "ak-pro-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6.2-astra",
    "label": "ak-pro-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-pro-gpt-6.2-sol",
    "label": "ak-pro-gpt-6.2-sol",
    "type": "text"
  },
  {
    "id": "ak-std-claude-fable-5",
    "label": "ak-std-claude-fable-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-fable-5-1",
    "label": "ak-std-claude-fable-5-1",
    "type": "text"
  },
  {
    "id": "ak-std-claude-fable-5-thinking",
    "label": "ak-std-claude-fable-5-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-haiku-4-5",
    "label": "ak-std-claude-haiku-4-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-haiku-4-5-20251001",
    "label": "ak-std-claude-haiku-4-5-20251001",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-5-20251101",
    "label": "ak-std-claude-opus-4-5-20251101",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-6",
    "label": "ak-std-claude-opus-4-6",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-6-thinking",
    "label": "ak-std-claude-opus-4-6-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-7",
    "label": "ak-std-claude-opus-4-7",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-7-thinking",
    "label": "ak-std-claude-opus-4-7-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-8",
    "label": "ak-std-claude-opus-4-8",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-4-8-thinking",
    "label": "ak-std-claude-opus-4-8-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-5",
    "label": "ak-std-claude-opus-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-5-5",
    "label": "ak-std-claude-opus-5-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-opus-5-thinking",
    "label": "ak-std-claude-opus-5-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-4-5",
    "label": "ak-std-claude-sonnet-4-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-4-6",
    "label": "ak-std-claude-sonnet-4-6",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-4-6-thinking",
    "label": "ak-std-claude-sonnet-4-6-thinking",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-5",
    "label": "ak-std-claude-sonnet-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-5-5",
    "label": "ak-std-claude-sonnet-5-5",
    "type": "text"
  },
  {
    "id": "ak-std-claude-sonnet-5-thinking",
    "label": "ak-std-claude-sonnet-5-thinking",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-fable-5",
    "label": "ak-trial-claude-fable-5",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-fable-5-1",
    "label": "ak-trial-claude-fable-5-1",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-haiku-4-5-20251001",
    "label": "ak-trial-claude-haiku-4-5-20251001",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-opus-4-5-20251101",
    "label": "ak-trial-claude-opus-4-5-20251101",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-opus-4-6",
    "label": "ak-trial-claude-opus-4-6",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-opus-4-7",
    "label": "ak-trial-claude-opus-4-7",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-opus-4-8",
    "label": "ak-trial-claude-opus-4-8",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-opus-5",
    "label": "ak-trial-claude-opus-5",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-sonnet-4-5-20250929",
    "label": "ak-trial-claude-sonnet-4-5-20250929",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-sonnet-4-6",
    "label": "ak-trial-claude-sonnet-4-6",
    "type": "text"
  },
  {
    "id": "ak-trial-claude-sonnet-5",
    "label": "ak-trial-claude-sonnet-5",
    "type": "text"
  },
  {
    "id": "ak-val-codex-auto-review",
    "label": "ak-val-codex-auto-review",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-5.6-sol",
    "label": "ak-val-gpt-5.6-sol",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-5.6-terra",
    "label": "ak-val-gpt-5.6-terra",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6-astra",
    "label": "ak-val-gpt-6-astra",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6-luna",
    "label": "ak-val-gpt-6-luna",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6-sol",
    "label": "ak-val-gpt-6-sol",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6.1-sol",
    "label": "ak-val-gpt-6.1-sol",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6.1-terra",
    "label": "ak-val-gpt-6.1-terra",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6.2-astra",
    "label": "ak-val-gpt-6.2-astra",
    "type": "text"
  },
  {
    "id": "ak-val-gpt-6.2-sol",
    "label": "ak-val-gpt-6.2-sol",
    "type": "text"
  }
],
};
