import { z } from 'zod'
import { fail, ok } from '@/lib/api'
import { getEpisode, getProject, getShot } from '@/lib/db'
import { getSeedanceModel, MAX_SHOT_DURATION, SEEDANCE_MODELS, validateSeedanceShot } from '@/lib/model-config'
import { optimizeStoryboardShot } from '@/lib/providers/deepseek'
import { findShotPromptBody } from '@/lib/shot-prompt-sections'

export const maxDuration = 600

const schema = z.object({
  model: z.string().refine(value => SEEDANCE_MODELS.some(model => model.id === value), '不支持的视频模型'),
  prompt: z.string().min(1).max(20_000),
  duration: z.number().int().min(4).max(MAX_SHOT_DURATION),
  instruction: z.string().trim().min(1).max(5_000),
})

export async function POST(request: Request, { params }: { params: Promise<{ shotId: string }> }) {
  try {
    const { shotId } = await params
    const shot = getShot(shotId)
    if (!shot) return fail('分镜不存在', 404)
    if (shot.status === 'generating') return fail('请等待分镜视频生成完成', 409)
    const episode = getEpisode(shot.episodeId)
    const project = getProject(shot.projectId)
    if (!project || episode?.status !== 'confirmed') return fail('请先定稿本集剧本', 409)
    const input = schema.parse(await request.json())
    if (!findShotPromptBody(input.prompt)?.body.trim()) return fail('请先填写「分镜提示词」正文', 400)
    const model = getSeedanceModel(input.model)
    const error = validateSeedanceShot(model, input.duration, 0)
    if (error) return fail(error, 400)
    return ok(await optimizeStoryboardShot({ ...input, model, episodeContent: episode.content, ratio: project.ratio }))
  } catch (error) {
    return fail(error, error instanceof z.ZodError ? 400 : 500)
  }
}
