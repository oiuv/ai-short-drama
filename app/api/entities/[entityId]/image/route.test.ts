import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEntity: vi.fn(),
  getProject: vi.fn(),
  addEntityImage: vi.fn(),
  buildEntityImagePrompt: vi.fn(),
  generateSeedreamImage: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  getEntity: mocks.getEntity,
  getProject: mocks.getProject,
  addEntityImage: mocks.addEntityImage,
  deleteEntityImage: vi.fn(),
  selectEntityImage: vi.fn(),
}))
vi.mock('@/lib/prompts', () => ({ buildEntityImagePrompt: mocks.buildEntityImagePrompt }))
vi.mock('@/lib/providers/seedream', () => ({ generateSeedreamImage: mocks.generateSeedreamImage }))

import { POST } from './route'

afterEach(() => vi.resetAllMocks())

describe('素材图生成画幅', () => {
  it.each([
    ['character', true, '9:16', '16:9'],
    ['character', false, '16:9', '3:4'],
    ['prop', true, '9:16', '16:9'],
    ['prop', false, '9:16', '1:1'],
    ['scene', true, '9:16', '9:16'],
    ['scene', false, '16:9', '16:9'],
  ])('%s 三视图=%s 项目=%s → %s', async (kind, threeView, projectRatio, expectedRatio) => {
    const entity = { id: 'entity', projectId: 'project', kind }
    const project = { ratio: projectRatio }
    mocks.getEntity.mockReturnValue(entity)
    mocks.getProject.mockReturnValue(project)
    mocks.buildEntityImagePrompt.mockReturnValue('绘制参考图')
    mocks.generateSeedreamImage.mockResolvedValue({ path: 'images/reference.png', prompt: '绘制参考图' })
    mocks.addEntityImage.mockReturnValue(entity)

    const response = await POST(new Request('http://localhost/api/entities/entity/image', {
      method: 'POST', body: JSON.stringify({ action: 'generate', threeView }),
    }), { params: Promise.resolve({ entityId: entity.id }) })

    expect(response.status).toBe(200)
    expect(mocks.buildEntityImagePrompt).toHaveBeenCalledWith(entity, project, threeView)
    expect(mocks.generateSeedreamImage).toHaveBeenCalledWith({
      prompt: '绘制参考图', ratio: expectedRatio, referencePath: null,
    })
  })
})
