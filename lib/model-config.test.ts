import { describe, expect, it } from 'vitest'
import {
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_MAX_OUTPUT_TOKENS,
  getSeedanceModel,
  validateSeedanceShot,
  seedreamSizeForRatio,
  SEEDANCE_MODELS,
  SEEDREAM_DEFAULT_MODEL,
} from './model-config'

describe('模型配置', () => {
  it('默认使用 DeepSeek V4 Flash，并请求当前模型的最大输出', () => {
    expect(DEEPSEEK_DEFAULT_MODEL).toBe('deepseek-v4-flash')
    expect(DEEPSEEK_MAX_OUTPUT_TOKENS).toBe(384_000)
  })

  it('默认使用 Seedream 5.5 并按画幅映射分辨率', () => {
    expect(SEEDREAM_DEFAULT_MODEL).toBe('doubao-seedream-5-5-261028')
    expect(seedreamSizeForRatio('9:16')).toBe('1584x2816')
    expect(seedreamSizeForRatio('3:4')).toBe('1776x2368')
    expect(seedreamSizeForRatio('1:1')).toBe('2048x2048')
    expect(seedreamSizeForRatio('16:9')).toBe('2816x1584')
  })

  it('按 Seedance 型号校验时长和参考图片数', () => {
    const [current, pro, fast, mini] = SEEDANCE_MODELS
    expect(getSeedanceModel().id).toBe('doubao-seedance-2-6-261215')
    expect(current.resolutions).toEqual(['720p', '1080p', '4k'])
    expect(validateSeedanceShot(current, 30, 30)).toBeUndefined()
    expect(validateSeedanceShot(current, 30, 31)).toContain('30 张')
    for (const model of [pro, fast, mini]) {
      expect(validateSeedanceShot(model, 15, 9)).toBeUndefined()
      expect(validateSeedanceShot(model, 30, 9)).toContain('4–15 秒')
      expect(validateSeedanceShot(model, 15, 10)).toContain('9 张')
    }
  })
})
