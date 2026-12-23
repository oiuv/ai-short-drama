import { z } from 'zod'
import {
  addShotVideo,
  getProjectBundle,
  getShot,
  markShotFailed,
  markShotGenerating,
  markShotSubmitting,
} from '@/lib/db'
import { fileToDataUrl, saveRemoteFile } from '@/lib/local-media'
import { createSeedanceTask, querySeedanceTask, type SeedanceContent } from '@/lib/providers/seedance'
import { getSeedanceModel, SEEDANCE_26_MODEL, SEEDANCE_MODELS, validateSeedanceShot } from '@/lib/model-config'
import {
  bindStoryboardReferencesForSeedance,
  getStoryboardReferenceTag,
  resolveStoryboardReferenceEntities,
} from '@/lib/storyboard-references'
import { fail, ok } from '@/lib/api'

export const maxDuration = 600
export const dynamic = 'force-dynamic'

const createSchema = z.object({
  model: z.string().refine(value => SEEDANCE_MODELS.some(model => model.id === value), '不支持的视频模型').optional(),
  resolution: z.enum(['480p', '720p', '1080p', '4k']).optional(),
})

export async function POST(request: Request, { params }: { params: Promise<{ shotId: string }> }) {
  let submittingShotId: string | null = null
  try {
    const { shotId } = await params
    const body = createSchema.parse(await request.json())
    const shot = getShot(shotId)
    if (!shot) return fail('分镜不存在', 404)
    if (shot.status === 'generating') return fail('该分镜正在生成中', 409)
    if (!shot.prompt.trim()) return fail('请先填写分镜提示词', 400)
    const bundle = getProjectBundle(shot.projectId)!
    const episode = bundle.episodes.find(item => item.id === shot.episodeId)
    if (episode?.status !== 'confirmed') return fail('请先定稿本集剧本，再生成分镜视频', 409)
    const model = getSeedanceModel(body.model || process.env.SEEDANCE_MODEL)
    const resolution = body.resolution ?? '720p'
    if (!model.resolutions.some(value => value === resolution)) return fail(`${model.name} 不支持 ${resolution}`, 400)
    const limitError = validateSeedanceShot(model, shot.duration, shot.referenceEntityIds.length)
    if (limitError) return fail(limitError, 400)

    const selectedReferences = shot.referenceEntityIds
      .map(id => bundle.entities.find(entity => entity.id === id))
      .filter((entity): entity is NonNullable<typeof entity> => Boolean(entity))
    const missingImages = selectedReferences.filter(entity => !entity.selectedImage?.path)
    if (missingImages.length) {
      return fail(`请先为参考素材生成并选定图片：${missingImages.map(entity => entity.variant ? `${entity.name} / ${entity.variant}` : entity.name).join('、')}`, 400)
    }
    const promptReferences = resolveStoryboardReferenceEntities(shot.prompt, bundle.entities)
    const selectedIds = new Set(selectedReferences.map(entity => entity.id))
    const unselectedTags = promptReferences.filter(entity => !selectedIds.has(entity.id))
    if (unselectedTags.length) {
      return fail(`提示词引用了未选中的素材：${unselectedTags.map(getStoryboardReferenceTag).join('、')}`, 400)
    }
    const prompt = bindStoryboardReferencesForSeedance(shot.prompt, selectedReferences, model.id === SEEDANCE_26_MODEL)
    const content: SeedanceContent[] = [{ type: 'text', text: prompt }]
    for (const entity of selectedReferences) {
      content.push({
        type: 'image_url',
        image_url: { url: await fileToDataUrl(entity.selectedImage!.path) },
        role: 'reference_image',
      })
    }
    markShotSubmitting(shot.id)
    submittingShotId = shot.id
    const taskId = await createSeedanceTask({
      model: model.id,
      content,
      ratio: bundle.project.ratio,
      resolution,
      duration: shot.duration,
    })
    return ok(markShotGenerating(shot.id, taskId, model.id, resolution), { status: 202 })
  } catch (error) {
    if (submittingShotId && getShot(submittingShotId)?.status === 'generating') {
      markShotFailed(submittingShotId, error instanceof Error ? error.message : 'Seedance 任务提交失败')
    }
    const status = error instanceof z.ZodError
      ? 400
      : error instanceof Error && error.message.includes('已在生成中')
        ? 409
        : 500
    return fail(error, status)
  }
}

export async function GET(_: Request, { params }: { params: Promise<{ shotId: string }> }) {
  const { shotId } = await params
  try {
    let shot = getShot(shotId)
    if (!shot) return fail('分镜不存在', 404)
    if (shot.status === 'success' && shot.selectedVideo?.path) return ok(shot)
    if (!shot.providerTaskId) return ok(shot)

    const task = await querySeedanceTask(shot.providerTaskId)
    if (task.status === 'failed' || task.status === 'expired' || task.status === 'cancelled') {
      return ok(markShotFailed(shot.id, task.error || `任务状态：${task.status}`))
    }
    if (task.status !== 'succeeded') return ok(shot)
    if (!task.videoUrl) return ok(markShotFailed(shot.id, 'Seedance 任务成功但未返回视频地址'))

    shot = getShot(shot.id)!
    if (shot.status === 'success' && shot.selectedVideo?.path) return ok(shot)
    const pending = shot.videos.find(version => version.providerTaskId === shot!.providerTaskId)
    const videoPath = await saveRemoteFile(task.videoUrl, 'videos', 'mp4')
    return ok(addShotVideo(shot.id, {
      path: videoPath,
      providerTaskId: shot.providerTaskId!,
      model: pending?.model || process.env.SEEDANCE_MODEL || SEEDANCE_MODELS[0].id,
      duration: task.duration || shot.duration,
      resolution: task.resolution || pending?.resolution || '720p',
    }))
  } catch (error) {
    const shot = getShot(shotId)
    if (shot?.status === 'generating') markShotFailed(shot.id, error instanceof Error ? error.message : '任务查询失败')
    return fail(error)
  }
}
