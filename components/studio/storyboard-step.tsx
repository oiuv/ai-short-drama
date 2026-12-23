'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clapperboard, Clock3, Loader2, Plus, Save, Sparkles, Trash2, Video } from 'lucide-react'
import { toast } from 'sonner'
import { confirmToast } from '@/components/confirm-toast'
import { useTimer } from '@/lib/hooks/use-timer'
import { getSeedanceModel, SEEDANCE_MODELS, validateSeedanceShot, type SeedanceModel } from '@/lib/model-config'
import { findShotPromptBody } from '@/lib/shot-prompt-sections'
import type { Entity, ProjectBundle, Shot } from '@/lib/types'
import { requestJson } from './client'

interface Props {
  bundle: ProjectBundle
  defaultModel: string
  refresh: (quiet?: boolean) => Promise<void>
}

const SPLIT_FEEDBACK_STAGES = [
  { startsAt: 0, title: '正在核对剧本与创作素材', detail: '识别本集角色、空镜场景、道具、音色和视觉风格。' },
  { startsAt: 25, title: '正在拆分剧情节拍与时长', detail: '按场景、对白、动作和情绪转折规划连续视频片段。' },
  { startsAt: 70, title: '正在规划镜头衔接与素材引用', detail: '匹配每个镜头出场的角色形象、场景和道具参考图。' },
  { startsAt: 130, title: '正在编写 Seedance 视频提示词', detail: '组织景别、运镜、动作、对白、声音和画面风格。' },
  { startsAt: 220, title: '正在检查完整性并组装结果', detail: '核对剧情覆盖、片段时长、素材引用和输出结构。' },
] as const

export function StoryboardStep({ bundle, defaultModel, refresh }: Props) {
  const confirmedEpisodes = useMemo(() => bundle.episodes.filter(episode => episode.status === 'confirmed'), [bundle.episodes])
  const [episodeId, setEpisodeId] = useState(confirmedEpisodes[0]?.id ?? '')
  const [model, setModel] = useState(defaultModel)
  const selectedModel = getSeedanceModel(model)
  const [resolution, setResolution] = useState<string>('720p')
  const [splitting, setSplitting] = useState(false)
  const [batching, setBatching] = useState(false)
  const [selectedShotIds, setSelectedShotIds] = useState<Set<string>>(() => new Set())
  const [dirtyShotIds, setDirtyShotIds] = useState<Set<string>>(() => new Set())
  const { elapsed: splitElapsed, formatted: splitElapsedTime } = useTimer(splitting)

  useEffect(() => {
    if (!confirmedEpisodes.some(episode => episode.id === episodeId)) setEpisodeId(confirmedEpisodes[0]?.id ?? '')
  }, [confirmedEpisodes, episodeId])
  useEffect(() => {
    if (!selectedModel.resolutions.some(value => value === resolution)) setResolution('720p')
  }, [selectedModel, resolution])

  const episode = bundle.episodes.find(item => item.id === episodeId)
  const shots = useMemo(() => bundle.shots.filter(shot => shot.episodeId === episodeId).sort((a, b) => a.shotOrder - b.shotOrder), [bundle.shots, episodeId])
  const availableEntities = useMemo(() => bundle.entities.filter(entity => (
    entity.selectedImage && (!episode || entity.episodes.length === 0 || entity.episodes.includes(episode.episodeNumber))
  )), [bundle.entities, episode])
  const episodeHasGenerating = shots.some(shot => shot.status === 'generating')
  const workflowBusy = splitting || batching
  const generatingIds = bundle.shots.filter(shot => shot.status === 'generating').map(shot => shot.id).join(',')
  const splitStageIndex = SPLIT_FEEDBACK_STAGES.reduce(
    (current, stage, index) => splitElapsed >= stage.startsAt ? index : current,
    0,
  )
  const splitStage = SPLIT_FEEDBACK_STAGES[splitStageIndex]

  useEffect(() => {
    const currentIds = new Set(shots.map(shot => shot.id))
    setSelectedShotIds(current => new Set([...current].filter(id => currentIds.has(id))))
    setDirtyShotIds(current => new Set([...current].filter(id => currentIds.has(id))))
  }, [shots])

  const handleDirtyChange = useCallback((shotId: string, dirty: boolean) => {
    setDirtyShotIds(current => {
      const next = new Set(current)
      if (dirty) next.add(shotId)
      else next.delete(shotId)
      return next
    })
  }, [])

  useEffect(() => {
    if (!generatingIds) return
    let cancelled = false
    const poll = async () => {
      const ids = generatingIds.split(',').filter(Boolean)
      let changed = false
      await Promise.all(ids.map(async id => {
        try {
          const shot = await requestJson<Shot>(`/api/shots/${id}/video`)
          if (shot.status !== 'generating') changed = true
        } catch { /* next poll */ }
      }))
      if (changed && !cancelled) await refresh(true)
    }
    void poll()
    const timer = setInterval(() => void poll(), 5000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [generatingIds, refresh])

  const split = async () => {
    if (!episode) return
    if (batching || episodeHasGenerating) {
      toast.info('请等待本集视频任务完成后再重新拆分')
      return
    }
    if (shots.length && !await confirmToast({
      title: '重新拆分本集分镜？',
      description: '本集现有镜头、视频版本记录和剪辑草稿将被替换；本地视频与已导出文件仍会保留。',
      confirmLabel: '重新拆分',
    })) return
    setSplitting(true)
    try {
      const next = await requestJson<Shot[]>(`/api/projects/${bundle.project.id}/storyboard`, {
        method: 'POST', body: JSON.stringify({ action: 'generate', episodeId: episode.id, model }),
      })
      await refresh(true)
      toast.success(`DeepSeek 已拆分 ${next.length} 个镜头`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '分镜拆分失败')
    } finally {
      setSplitting(false)
    }
  }

  const add = async () => {
    if (!episode) return
    try {
      await requestJson(`/api/projects/${bundle.project.id}/storyboard`, {
        method: 'POST', body: JSON.stringify({ action: 'add', episodeId: episode.id }),
      })
      await refresh(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '添加失败')
    }
  }

  const generateVideo = async (shotId: string, silent = false) => {
    try {
      await requestJson<Shot>(`/api/shots/${shotId}/video`, {
        method: 'POST', body: JSON.stringify({ model, resolution }),
      })
      if (!silent) await refresh(true)
      if (!silent) toast.success('Seedance 任务已提交')
    } catch (error) {
      if (!silent) toast.error(error instanceof Error ? error.message : '提交失败')
      throw error
    }
  }

  const batchGenerate = async () => {
    if (splitting) return toast.info('请等待分镜拆分完成后再提交视频任务')
    const selected = shots.filter(shot => selectedShotIds.has(shot.id))
    if (!selected.length) return toast.info('请先勾选要批量生成的镜头')
    if (selected.some(shot => dirtyShotIds.has(shot.id))) return toast.error('选中的镜头有未保存修改，请先保存后再批量生成')
    const pending = selected.filter(shot => shot.status !== 'generating' && shot.prompt.trim())
    if (!pending.length) return toast.info('选中的镜头没有可提交任务')
    for (const shot of pending) {
      const error = validateSeedanceShot(selectedModel, shot.duration, shot.referenceEntityIds.length)
      if (error) return toast.error(`镜头 ${shot.shotOrder}：${error}`)
    }
    if (!await confirmToast({
      title: `提交 ${pending.length} 个视频任务？`,
      description: 'Seedance 任务将按每组 2 个控制并发，提交后可在分镜列表查看进度。',
      confirmLabel: '确认提交',
      tone: 'warning',
    })) return
    setBatching(true)
    try {
      let succeeded = 0
      for (let index = 0; index < pending.length; index += 2) {
        const group = pending.slice(index, index + 2)
        const results = await Promise.allSettled(group.map(shot => generateVideo(shot.id, true)))
        succeeded += results.filter(result => result.status === 'fulfilled').length
      }
      await refresh(true)
      if (succeeded === pending.length) toast.success(`已提交 ${succeeded}/${pending.length} 个视频任务`)
      else toast.error(`批量提交完成：${succeeded} 成功，${pending.length - succeeded} 失败`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '刷新分镜状态失败')
    } finally {
      setBatching(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5">
      <section className="panel p-5 md:p-6">
        <div className="grid gap-5 min-[1500px]:grid-cols-[480px_minmax(0,1fr)] min-[1500px]:items-end">
          <div className="min-w-0">
            <div className="label">Shot planning & generation</div>
            <h3 className="display-type text-2xl font-semibold">分镜导演台</h3>
            <p className="mt-1 text-sm text-[var(--muted)]">按所选视频模型拆镜、优化和生成，使用角色、场景和道具的本地图片作为参考。</p>
          </div>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2 md:grid-cols-3 min-[1500px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(88px,.55fr)_auto_auto]">
            <label><span className="label">已定稿分集</span><select className="field" value={episodeId} disabled={workflowBusy} onChange={e => { setEpisodeId(e.target.value); setSelectedShotIds(new Set()) }}>{confirmedEpisodes.map(item => <option key={item.id} value={item.id}>第{item.episodeNumber}集 · {item.title}</option>)}</select></label>
            <label><span className="label">视频模型</span><select className="field" value={model} disabled={workflowBusy} onChange={e => setModel(e.target.value)}>{SEEDANCE_MODELS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label><span className="label">分辨率</span><select className="field" value={resolution} disabled={workflowBusy} onChange={e => setResolution(e.target.value)}>{selectedModel.resolutions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
            <button className="btn-secondary self-end whitespace-nowrap" disabled={!episode || workflowBusy || episodeHasGenerating} onClick={() => void split()}>{splitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{splitting ? `拆分中 ${splitElapsedTime}` : shots.length ? '重新拆分' : 'AI 拆分'}</button>
            <button className="btn-primary self-end whitespace-nowrap md:col-span-2 min-[1500px]:col-span-1" disabled={!selectedShotIds.size || workflowBusy} onClick={() => void batchGenerate()}>{batching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}批量生成{selectedShotIds.size ? ` (${selectedShotIds.size})` : ''}</button>
          </div>
        </div>
        {splitting && (
          <div className="mt-5 rounded-xl border border-[var(--projector)]/30 bg-[var(--projector)]/[.08] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3" role="status">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--projector)]/15"><Loader2 className="h-4 w-4 animate-spin text-[var(--projector)]" /></span>
                <div className="min-w-0">
                  <div className="timecode text-[10px] text-[var(--muted)]">AI 分镜导演 · 阶段 {splitStageIndex + 1}/{SPLIT_FEEDBACK_STAGES.length}</div>
                  <strong className="mt-1 block text-sm">{splitStage.title}</strong>
                  <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{splitStage.detail} 剧本越长，等待时间越久，完成后会自动载入结果。</p>
                </div>
              </div>
              <span className="timecode flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white/70 px-3 py-2 text-xs text-[var(--ink)]" aria-hidden="true"><Clock3 className="h-3.5 w-3.5 text-[var(--projector)]" />已用时 {splitElapsedTime}</span>
            </div>
            <div className="mt-4 grid grid-cols-5 gap-1.5" aria-hidden="true">
              {SPLIT_FEEDBACK_STAGES.map((stage, index) => <span key={stage.title} className={`h-1.5 rounded-full ${index <= splitStageIndex ? 'bg-[var(--projector)]' : 'bg-[var(--line)]'}`} />)}
            </div>
          </div>
        )}
      </section>

      {!episode ? (
        <div className="panel py-24 text-center text-sm text-[var(--muted)]">请先在剧本步骤创建并定稿分集。</div>
      ) : shots.length === 0 ? (
        <div className="panel flex flex-col items-center border-dashed py-24 text-center"><Clapperboard className="mb-4 h-10 w-10 text-[var(--projector)]" /><strong className="text-lg">本集还没有分镜</strong><p className="mt-2 text-sm text-[var(--muted)]">确认剧本和素材后，让 DeepSeek 拆成可生成的视频镜头。</p><button className="btn-primary mt-5" disabled={workflowBusy} onClick={() => void split()}>{splitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{splitting ? `拆分中 · ${splitElapsedTime}` : 'AI 拆分本集'}</button></div>
      ) : (
        <div className="space-y-4">
          <div className="panel-muted flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[var(--muted)]">
            <span>勾选需要一起提交的镜头；有未保存修改时会阻止批量生成。</span>
            <button className="btn-secondary !min-h-8 !py-1.5" disabled={workflowBusy} onClick={() => setSelectedShotIds(current => current.size === shots.length ? new Set() : new Set(shots.map(shot => shot.id)))}>{selectedShotIds.size === shots.length ? '清空选择' : '全选本集'}</button>
          </div>
          {shots.map(shot => (
            <ShotCard key={shot.id + shot.updatedAt} shot={shot} entities={availableEntities} ratio={bundle.project.ratio} model={selectedModel} selected={selectedShotIds.has(shot.id)} locked={workflowBusy} onToggleSelected={() => setSelectedShotIds(current => { const next = new Set(current); if (next.has(shot.id)) next.delete(shot.id); else next.add(shot.id); return next })} onDirtyChange={handleDirtyChange} refresh={refresh} onGenerate={generateVideo} />
          ))}
          <button className="panel flex w-full items-center justify-center border-dashed py-5 text-sm font-semibold text-[var(--muted)] hover:border-[var(--projector)] hover:text-[var(--ink)]" disabled={workflowBusy} onClick={() => void add()}><Plus className="mr-2 h-4 w-4" /> 手动追加镜头</button>
        </div>
      )}
    </div>
  )
}

function ShotCard({ shot, entities, ratio, model, selected, locked, onToggleSelected, onDirtyChange, refresh, onGenerate }: {
  shot: Shot
  entities: Entity[]
  ratio: string
  model: SeedanceModel
  selected: boolean
  locked: boolean
  onToggleSelected: () => void
  onDirtyChange: (shotId: string, dirty: boolean) => void
  refresh: (quiet?: boolean) => Promise<void>
  onGenerate: (shotId: string) => Promise<void>
}) {
  const [prompt, setPrompt] = useState(shot.prompt)
  const [durationText, setDurationText] = useState(String(shot.duration))
  const duration = Number(durationText)
  const [referenceIds, setReferenceIds] = useState(shot.referenceEntityIds)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [showOptimize, setShowOptimize] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [optimizing, setOptimizing] = useState(false)
  const [previousPrompt, setPreviousPrompt] = useState<string | null>(null)
  const { formatted: optimizeTime } = useTimer(optimizing)
  const [unplayableVideo, setUnplayableVideo] = useState<string | null>(null)
  const dirty = prompt !== shot.prompt || duration !== shot.duration || JSON.stringify(referenceIds) !== JSON.stringify(shot.referenceEntityIds)
  const editLocked = locked || shot.status === 'generating' || optimizing || saving || generating
  const limitError = validateSeedanceShot(model, duration, referenceIds.length)
  const canOptimize = Boolean(findShotPromptBody(prompt)?.body.trim())

  useEffect(() => {
    onDirtyChange(shot.id, dirty)
    return () => onDirtyChange(shot.id, false)
  }, [dirty, onDirtyChange, shot.id])

  const save = async (quiet = false) => {
    setSaving(true)
    try {
      await requestJson(`/api/shots/${shot.id}`, { method: 'PATCH', body: JSON.stringify({ prompt, duration, referenceEntityIds: referenceIds }) })
      await refresh(true)
      if (!quiet) toast.success(`镜头 ${shot.shotOrder} 已保存`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
      throw error
    } finally {
      setSaving(false)
    }
  }

  const generate = async () => {
    setGenerating(true)
    try {
      if (dirty) await save(true)
      await onGenerate(shot.id)
    } catch {
      // 保存与提交分别显示自己的错误。
    } finally {
      setGenerating(false)
    }
  }

  const optimize = async () => {
    if (editLocked || limitError || !canOptimize || !instruction.trim()) return
    setOptimizing(true)
    try {
      const result = await requestJson<{ prompt: string; warning: string }>(`/api/shots/${shot.id}/optimize`, {
        method: 'POST',
        body: JSON.stringify({ model: model.id, prompt, duration, instruction }),
      })
      setPreviousPrompt(prompt)
      setPrompt(result.prompt)
      setShowOptimize(false)
      if (result.warning) toast.warning(result.warning, { duration: 8000 })
      else toast.success('已回填优化结果，请确认后保存')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '分镜优化失败')
    } finally {
      setOptimizing(false)
    }
  }

  const remove = async () => {
    if (!await confirmToast({
      title: `删除镜头 ${shot.shotOrder}？`,
      description: '该镜头及其视频版本记录将被删除，剪辑草稿会移除这个镜头；本地视频与已导出文件仍会保留。',
      confirmLabel: '删除镜头',
    })) return
    try {
      await requestJson(`/api/shots/${shot.id}`, { method: 'DELETE' })
      await refresh(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败')
    }
  }

  const selectVideo = async (videoId: string) => {
    try {
      await requestJson(`/api/shots/${shot.id}`, { method: 'PATCH', body: JSON.stringify({ selectedVideoId: videoId }) })
      await refresh(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '切换视频版本失败')
    }
  }

  const updateVideo = async (videoId: string, fields: { rating?: number | null; note?: string }) => {
    try {
      await requestJson(`/api/shots/${shot.id}/videos/${videoId}`, {
        method: 'PATCH', body: JSON.stringify(fields),
      })
      await refresh(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新视频版本失败')
    }
  }

  const removeVideo = async (videoId: string) => {
    if (!await confirmToast({
      title: '删除这个视频版本？',
      description: '该版本将软删除且本地视频保留；若是当前版本，有其他版本会自动切换并保留剪辑布局，否则剪辑草稿会移除该镜头。已有成片需重新导出。',
      confirmLabel: '删除版本',
    })) return
    try {
      await requestJson(`/api/shots/${shot.id}/videos/${videoId}`, { method: 'DELETE' })
      await refresh(true)
      toast.success('视频版本已删除')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除视频版本失败')
    }
  }

  const statusStyle = shot.status === 'success' ? 'bg-emerald-100 text-emerald-700' : shot.status === 'generating' ? 'bg-blue-100 text-blue-700' : shot.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'
  const completeVideos = shot.videos.filter(video => video.path)
  const activeVideo = shot.selectedVideo?.path ? shot.selectedVideo : completeVideos[0] ?? null

  return (
    <article className="panel overflow-hidden">
      <div className="grid xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="p-5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={selected} disabled={locked} onChange={onToggleSelected} /> 批量选择</label>
            <span className="timecode rounded-md bg-[var(--navy)] px-2.5 py-1 text-xs text-white">SHOT {String(shot.shotOrder).padStart(2, '0')}</span>
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${statusStyle}`}>{shot.status === 'success' ? '已完成' : shot.status === 'generating' ? '生成中' : shot.status === 'failed' ? '失败' : '待生成'}</span>
            <label className="ml-auto flex items-center gap-2 text-xs text-[var(--muted)]">时长 <input type="number" min={model.minDuration} max={model.maxDuration} className="field !w-20 !py-1.5" value={durationText} disabled={editLocked} onChange={e => setDurationText(e.target.value)} /> 秒</label>
          </div>
          <label className="mt-4 block"><span className="label">Seedance 提示词</span><textarea className="field min-h-[35rem] resize-y leading-6" value={prompt} disabled={editLocked} onChange={e => setPrompt(e.target.value)} placeholder="主体、动作、台词、景别、运镜、光线与声音…" /></label>
          <div className="mt-4">
            <div className="label">Base64 参考素材 · {referenceIds.length} / {model.maxImages} 张</div>
            <div className="flex flex-wrap gap-2">
              {entities.map(entity => {
                const selected = referenceIds.includes(entity.id)
                return <button key={entity.id} aria-pressed={selected} disabled={editLocked || (!selected && referenceIds.length >= model.maxImages)} onClick={() => setReferenceIds(current => selected ? current.filter(id => id !== entity.id) : current.length < model.maxImages ? [...current, entity.id] : current)} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${selected ? 'border-[var(--projector)] bg-[var(--projector)]/10' : 'border-[var(--line)] bg-white'}`}><img src={entity.selectedImage!.url} alt="" className="h-7 w-7 rounded object-cover" /><span>{entity.name}{entity.variant ? ` / ${entity.variant}` : ''}</span></button>
              })}
              {!entities.length && <span className="text-xs text-[var(--muted)]">本集暂无已定稿图片，仍可纯文本生成。</span>}
            </div>
          </div>
          {shot.error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{shot.error}</p>}
          {limitError && <p className="mt-3 text-xs text-red-700">{limitError}</p>}
          {showOptimize && (
            <div className="panel-muted mt-4 p-4">
              <label><span className="label">本镜头优化要求</span>
                <textarea className="field min-h-20 resize-y" rows={3} maxLength={5000} value={instruction} disabled={editLocked} onChange={event => setInstruction(event.target.value)} placeholder="例如：加强结尾的情绪特写，保留台词和动作顺序。" />
              </label>
              <div className="mt-3 flex items-center justify-end gap-2">
                <button className="btn-secondary" disabled={editLocked} onClick={() => setShowOptimize(false)}>取消</button>
                <button className="btn-primary" disabled={editLocked || Boolean(limitError) || !canOptimize || !instruction.trim()} onClick={() => void optimize()}>
                  {optimizing ? <><Loader2 className="h-4 w-4 animate-spin" />优化中 · {optimizeTime}</> : '开始优化'}
                </button>
              </div>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <button className="btn-secondary" disabled={editLocked || !dirty || Boolean(limitError)} onClick={() => void save().catch(() => undefined)}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} 保存镜头</button>
            <button className="btn-secondary" disabled={editLocked || !canOptimize} title={canOptimize ? '仅优化分镜正文' : '提示词需要包含「分镜提示词：」区块'} onClick={() => setShowOptimize(value => !value)}><Sparkles className="h-4 w-4" /> AI 优化</button>
            {previousPrompt !== null && <button className="btn-secondary" disabled={editLocked} onClick={() => { setPrompt(previousPrompt); setPreviousPrompt(null) }}>撤销优化</button>}
            <button className="btn-primary" disabled={editLocked || Boolean(limitError) || !prompt.trim()} onClick={() => void generate()}>{generating || shot.status === 'generating' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}{shot.selectedVideo ? '再生成一个版本' : '生成分镜视频'}</button>
            <button className="btn-danger ml-auto" disabled={editLocked} onClick={() => void remove()}><Trash2 className="h-4 w-4" /> 删除</button>
          </div>
        </div>
        <div className="border-t border-[var(--line)] bg-[var(--navy)] p-4 text-white xl:border-l xl:border-t-0">
          <div className="timecode mb-3 flex items-center justify-between text-[10px] text-white/45"><span>VIDEO TAKE · {ratio}</span><span>{completeVideos.length} VERSIONS</span></div>
          <div className={`flex items-center justify-center overflow-hidden rounded-xl bg-black/45 ${ratio === '9:16' ? 'mx-auto aspect-[9/16] w-full max-w-[20rem]' : 'aspect-video w-full'}`}>
            {activeVideo?.url ? (
              unplayableVideo === activeVideo.url
                ? <p className="p-4 text-center text-sm text-white/80">浏览器无法播放此视频。<br /><a className="underline" href={activeVideo.url} download>下载原片</a></p>
                : <video key={activeVideo.url} src={activeVideo.url} onError={() => setUnplayableVideo(activeVideo.url)} controls playsInline preload="metadata" className="h-full w-full object-contain" />
            ) : shot.status === 'generating' ? <div className="text-center text-xs text-white/60"><Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-[var(--projector)]" />Seedance 正在制作</div> : <Video className="h-10 w-10 text-white/15" />}
          </div>
          {completeVideos.length > 0 && <div className="mt-3 flex gap-2 overflow-x-auto">{completeVideos.map((video, index) => <button key={video.id} disabled={editLocked} onClick={() => void selectVideo(video.id)} className={`timecode rounded-lg border px-3 py-2 text-[10px] ${video.id === activeVideo?.id ? 'border-[var(--projector)] bg-[var(--projector)]/10 text-[var(--projector)]' : 'border-white/10 text-white/50'}`}>TAKE {String(index + 1).padStart(2, '0')}</button>)}</div>}
          {activeVideo && (
            <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-white/[.04] p-3 text-xs text-white/65">
              <div className="flex items-start justify-between gap-3">
                <div><strong className="block text-white">{SEEDANCE_MODELS.find(item => item.id === activeVideo.model)?.name || activeVideo.model}</strong><span>{activeVideo.resolution} · {activeVideo.duration.toFixed(1)} 秒 · {new Date(activeVideo.createdAt).toLocaleString('zh-CN')}</span></div>
                <button className="btn-quiet !min-h-7 !px-1.5 !text-white/50 hover:!text-red-300" disabled={locked || shot.status === 'generating'} onClick={() => void removeVideo(activeVideo.id)} title="删除当前视频版本"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
              <div className="flex items-center gap-1" aria-label="视频版本评分">
                {[1, 2, 3, 4, 5].map(star => <button key={star} disabled={editLocked} className={`text-base ${(activeVideo.rating ?? 0) >= star ? 'text-amber-300' : 'text-white/20'} hover:text-amber-200`} onClick={() => void updateVideo(activeVideo.id, { rating: activeVideo.rating === star ? null : star })} aria-label={`${star} 星`}>★</button>)}
              </div>
              <input className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1.5 text-xs text-white placeholder:text-white/30 focus:border-[var(--projector)] focus:outline-none" defaultValue={activeVideo.note} disabled={editLocked} maxLength={200} placeholder="给这个版本添加备注…" onBlur={event => { const note = event.target.value.trim(); if (note !== activeVideo.note) void updateVideo(activeVideo.id, { note }) }} />
              <details><summary className="cursor-pointer text-white/55 hover:text-white">查看生成提示词快照</summary><p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap leading-5 text-white/55">{activeVideo.prompt || '该版本没有提示词快照'}</p></details>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}
