const BODY_HEADER = /^分镜提示词[:：][ \t]*(?:\r?\n|$)/m
const SECTION_HEADER = /^[ \t]*(?:素材引用与主体定义|参考素材定义|分镜提示词|音色说明|风格与画质|约束条件)[ \t]*[:：]/m

export function findShotPromptBody(prompt: string) {
  const header = BODY_HEADER.exec(prompt)
  if (!header) return null
  const start = header.index + header[0].length
  const rest = prompt.slice(start)
  const section = SECTION_HEADER.exec(rest)
  const block = rest.slice(0, section?.index ?? rest.length)
  const body = block.trimEnd()
  return { start, end: start + body.length, body }
}

export function replaceShotPromptBody(prompt: string, nextBody: string): string {
  const current = findShotPromptBody(prompt)
  if (!current?.body.trim()) throw new Error('请先填写「分镜提示词」正文')
  const body = nextBody.trim()
  if (!body || SECTION_HEADER.test(body) || /@|图片\s*\d+|视频\s*\d+|音频\s*\d+/u.test(body)) {
    throw new Error('AI 返回了额外区块或素材引用，请重试')
  }
  const result = prompt.slice(0, current.start) + body + prompt.slice(current.end)
  if (result.length > 20_000) throw new Error('优化结果超过提示词长度限制')
  return result
}
