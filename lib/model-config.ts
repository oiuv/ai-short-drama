export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-v4-flash'
export const DEEPSEEK_MAX_OUTPUT_TOKENS = 384_000
export const MAX_SCRIPT_EPISODES_PER_REQUEST = 10
export const SEEDREAM_DEFAULT_MODEL = 'doubao-seedream-5-5-261028'
export const SEEDANCE_26_MODEL = 'doubao-seedance-2-6-261215'

export const SEEDANCE_MODELS = [
  {
    id: SEEDANCE_26_MODEL,
    name: 'Seedance 2.6',
    resolutions: ['720p', '1080p', '4k'],
    minDuration: 4,
    maxDuration: 30,
    maxImages: 30,
  },
  {
    id: 'doubao-seedance-2-0-260128',
    name: 'Seedance 2.0 Pro',
    resolutions: ['480p', '720p', '1080p', '4k'],
    minDuration: 4,
    maxDuration: 15,
    maxImages: 9,
  },
  {
    id: 'doubao-seedance-2-0-fast-260128',
    name: 'Seedance 2.0 Fast',
    resolutions: ['480p', '720p'],
    minDuration: 4,
    maxDuration: 15,
    maxImages: 9,
  },
  {
    id: 'doubao-seedance-2-0-mini-260615',
    name: 'Seedance 2.0 Mini',
    resolutions: ['480p', '720p'],
    minDuration: 4,
    maxDuration: 15,
    maxImages: 9,
  },
] as const

export type SeedanceModel = typeof SEEDANCE_MODELS[number]
export const MAX_SHOT_DURATION = Math.max(...SEEDANCE_MODELS.map(model => model.maxDuration))
export const MAX_SHOT_IMAGES = Math.max(...SEEDANCE_MODELS.map(model => model.maxImages))

export function seedreamSizeForRatio(ratio: string, model: string = SEEDREAM_DEFAULT_MODEL): string {
  if (model === SEEDREAM_DEFAULT_MODEL) {
    const sizes: Record<string, string> = {
      '16:9': '2816x1584',
      '9:16': '1584x2816',
      '3:4': '1776x2368',
      '1:1': '2048x2048',
    }
    return sizes[ratio] ?? sizes['16:9']
  }
  const sizes: Record<string, string> = {
    '16:9': '2848x1600',
    '9:16': '1600x2848',
    '4:3': '2304x1728',
    '3:4': '1728x2304',
    '1:1': '2048x2048',
    '3:2': '2496x1664',
    '2:3': '1664x2496',
    '21:9': '3136x1344',
  }
  return sizes[ratio] ?? sizes['16:9']
}

export function getSeedanceModel(modelId?: string): SeedanceModel {
  return SEEDANCE_MODELS.find(model => model.id === modelId) ?? SEEDANCE_MODELS[0]
}

export function validateSeedanceShot(model: SeedanceModel, duration: number, imageCount: number): string | undefined {
  if (!Number.isInteger(duration) || duration < model.minDuration || duration > model.maxDuration) {
    return `${model.name} 的镜头时长须为 ${model.minDuration}–${model.maxDuration} 秒，请调整时长或切换模型`
  }
  if (imageCount > model.maxImages) return `${model.name} 最多支持 ${model.maxImages} 张参考图，请减少引用或切换模型`
}
