import { describe, expect, it } from 'vitest'
import { replaceShotPromptBody } from './shot-prompt-sections'

describe('局部优化分镜', () => {
  const prefix = '素材引用与主体定义:\r\n- 将 @林夏-默认造型 定义为角色「林夏」\r\n\r\n分镜提示词：\r\n'
  const suffix = '\r\n\r\n音色说明:\r\n低声\r\n\r\n风格与画质:\r\n电影质感\r\n\r\n约束条件:\r\n无字幕'
  const prompt = prefix + '场景：客厅\r\n镜头1：林夏起身。' + suffix

  it('只替换正文并保留其余内容和换行', () => {
    const body = '场景：客厅\n镜头1：近景，林夏缓缓起身。'
    expect(replaceShotPromptBody(prompt, body)).toBe(prefix + body + suffix)
  })

  it.each(['镜头1：@林夏-默认造型起身', '镜头1：图片1起身', '镜头1：林夏起身\n风格与画质：改为水墨'])('拒绝改动受保护内容 %s', body => {
    expect(() => replaceShotPromptBody(prompt, body)).toThrow('额外区块或素材引用')
  })

  it('拒绝缺少分镜正文的提示词', () => {
    expect(() => replaceShotPromptBody('普通提示词', '镜头1：林夏起身')).toThrow('分镜提示词')
  })
})
