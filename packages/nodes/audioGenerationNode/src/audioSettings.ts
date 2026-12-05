import type { NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";

export const languageOptions = [
  { label: "中文", value: "zh-CN" },
  { label: "英文", value: "en" },
];
export const sampleRateOptions = [8000, 16000, 24000, 48000];
export const formatOptions = ["wav", "mp3", "pcm", "ogg_opus"];

export function getAudioModelOptions(model: NodeMediaModel | undefined) {
  return {
    languages: model?.audioOptions?.languages?.map(value => languageOptions.find(item => item.value === value) ?? { value, label: value })
      ?? (model?.catalogManaged ? [] : languageOptions),
    sampleRates: model?.audioOptions?.sampleRates ?? (model?.catalogManaged ? [] : sampleRateOptions),
    formats: model?.audioOptions?.formats ?? (model?.catalogManaged ? [] : formatOptions),
  };
}
