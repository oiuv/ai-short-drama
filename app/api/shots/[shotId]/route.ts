import { z } from 'zod'
import { deleteShot, getShot, updateShot } from '@/lib/db'
import { fail, ok } from '@/lib/api'
import { MAX_SHOT_DURATION, MAX_SHOT_IMAGES } from '@/lib/model-config'

const updateSchema = z.object({
  prompt: z.string().max(20_000).optional(),
  duration: z.number().int().min(4).max(MAX_SHOT_DURATION).optional(),
  referenceEntityIds: z.array(z.string().uuid()).max(MAX_SHOT_IMAGES).optional(),
  selectedVideoId: z.string().uuid().optional(),
})

export async function PATCH(request: Request, { params }: { params: Promise<{ shotId: string }> }) {
  try {
    const { shotId } = await params
    if (!getShot(shotId)) return fail('分镜不存在', 404)
    const shot = updateShot(shotId, updateSchema.parse(await request.json()))
    return shot ? ok(shot) : fail('分镜或视频版本不存在', 404)
  } catch (error) {
    return fail(error, error instanceof z.ZodError ? 400 : 500)
  }
}

export async function DELETE(_: Request, { params }: { params: Promise<{ shotId: string }> }) {
  try {
    const { shotId } = await params
    const shot = getShot(shotId)
    if (!shot) return fail('分镜不存在', 404)
    if (shot.status === 'generating') return fail('分镜视频正在生成，完成后才能删除镜头', 409)
    return deleteShot(shotId) ? ok({ deleted: true }) : fail('分镜不存在', 404)
  } catch (error) {
    return fail(error, error instanceof Error && error.message.includes('正在生成') ? 409 : 500)
  }
}
