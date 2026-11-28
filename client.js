/*
 * Super DSH — Client console.
 *
 * A plain-JS DSH Client module: no bundler, no imported Harness package, only
 * `react` from the module table. The console reads the package-private
 * `/super-dsh/api` route; every byte of display data is Host-derived.
 */
window.__ModuleLoader__.load({
  id: 'super-dsh',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const API = '/super-dsh/api'

    // Chinese-first default: the console is Chinese, so show RMB by default.
    const DISPLAY = { currency: 'CNY', rate: 7.1 }
    const COPY = {
      brand: 'Super DSH',
      series: 'TRYING 系列 · TRY MORE INTERESTING',
      tagline: '超长上下文 · Super Agent · API 安全',
      tabs: [
        ['overview', '总览'], ['context', '上下文'], ['agent', 'Super Agent'],
        ['security', 'API 安全'], ['settings', '设置'], ['about', '关于'],
      ],
      modes: [
        ['auto', '自动', '跟随任务复杂度'],
        ['fast', '极速', '简单任务直接答'],
        ['ppt', 'PPT', '大纲→页面→校验'],
        ['code', '代码', '读文件→最小改→测试'],
        ['paper', '论文', '结构→引用→证据'],
        ['data', '数据', '口径→公式→校验'],
        ['research', '研究', '检索→来源→结论'],
        ['translate', '翻译', '术语→语气→格式'],
        ['writing', '写作', '提纲→正文→自检'],
      ],
      loading: '正在读取 Super DSH 数据…',
      empty: '还没有数据。',
      refresh: '整理当前会话',
      reindex: '重建档案',
      openOriginal: '读取原文',
      search: '搜索',
      close: '关闭',
    }

    const bus = {
      open: false,
      listeners: new Set(),
      set(next) {
        bus.open = Boolean(next)
        for (const listener of bus.listeners) listener(bus.open)
      },
      toggle() { bus.set(!bus.open) },
    }

    function useBusOpen() {
      const [open, setOpen] = useState(bus.open)
      useEffect(() => {
        const listener = (value) => setOpen(value)
        bus.listeners.add(listener)
        return () => bus.listeners.delete(listener)
      }, [])
      return [open, bus.set]
    }

    function fmtSize(value) {
      const n = Number(value) || 0
      if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`
      if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`
      return `${Math.round(n)} B`
    }

    function fmtInt(value) {
      const number = Number(value) || 0
      if (number >= 1e9) return `${(number / 1e9).toFixed(2)}B`
      if (number >= 1e6) return `${(number / 1e6).toFixed(2)}M`
      if (number >= 1e3) return `${(number / 1e3).toFixed(1)}k`
      return String(Math.round(number))
    }
    function fmtMoney(value, digits = 4) {
      const usd = Number(value) || 0
      const number = DISPLAY.currency === 'CNY' ? usd * DISPLAY.rate : usd
      const symbol = DISPLAY.currency === 'CNY' ? '¥' : '$'
      if (number === 0) return `${symbol}0.0000`
      if (Math.abs(number) < 0.01) return `${symbol}${number.toFixed(digits)}`
      return `${symbol}${number.toFixed(2)}`
    }
    function fmtTime(ts) {
      if (!ts) return '—'
      try {
        return new Date(ts).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      } catch { return '—' }
    }
    function fmtDate(ts) {
      if (!ts) return '—'
      try { return new Date(ts).toLocaleDateString('zh-CN') } catch { return '—' }
    }
    function shortId(value) { return String(value ?? '').slice(-8) }
    function pct(part, total) { return total > 0 ? Math.round(part * 100 / total) : 0 }

    async function apiGet(query) {
      const response = await fetch(`${API}/dashboard${query ? `?${query}` : ''}`, {
        headers: { accept: 'application/json' }, credentials: 'same-origin',
      })
      if (!response.ok) throw new Error(`Super DSH API HTTP ${response.status}`)
      return response.json()
    }
    async function apiPost(body) {
      const response = await fetch(`${API}/action`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body || {}),
      })
      const value = await response.json().catch(() => ({}))
      if (!response.ok || value.ok === false) throw new Error(value.error || `Super DSH API HTTP ${response.status}`)
      return value
    }

    function useDashboard(sessionId, scope = 'current', intervalMs = 5000) {
      const [data, setData] = useState(null)
      const [error, setError] = useState('')
      const [nonce, setNonce] = useState(0)
      useEffect(() => {
        let alive = true
        const tick = async () => {
          try {
            const query = `${sessionId ? `sessionId=${encodeURIComponent(sessionId)}&` : ''}scope=${scope === 'current' ? 'current' : 'all'}`
            const next = await apiGet(query)
            if (!alive) return
            setData(next)
            setError('')
          } catch (err) {
            if (alive) setError(String(err?.message ?? err))
          }
        }
        tick()
        const timer = setInterval(tick, intervalMs)
        return () => { alive = false; clearInterval(timer) }
      }, [sessionId, scope, intervalMs, nonce])
      return [data, error, () => setNonce((value) => value + 1)]
    }

    function useCurrentSessionId(props) {
      const useSessions = props?.useSessions
      // Slot standard prop. The main-view retention bit identifies the conversation
      // the user is currently looking at.
      return useSessions
        ? useSessions((state) => {
            const entry = Object.entries(state?.byId ?? {}).find(([, row]) => (row?.retainedBy?.mainView ?? 0) > 0)
            return entry ? entry[0] : ''
          })
        : ''
    }

    function useNow(intervalMs = 30000) {
      const [now, setNow] = useState(Date.now())
      useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs)
        return () => clearInterval(timer)
      }, [intervalMs])
      return now
    }

    function Icon(props) {
      const name = props.name
      const paths = {
        spark: 'M12 2l1.7 5.3L19 9l-5.3 1.7L12 16l-1.7-5.3L5 9l5.3-1.7L12 2z',
        close: 'M6 6l12 12M18 6L6 18',
        refresh: 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5',
        chevron: 'M9 6l6 6-6 6',
        shield: 'M12 3l8 3v6c0 5-3.4 8.3-8 9-4.6-.7-8-4-8-9V6l8-3z',
        archive: 'M4 7h16v13H4zM3 4h18v3H3zM9 11h6',
        link: 'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
        search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
        terminal: 'M4 5h16v14H4zM7 9l2.5 2.5L7 14M12 14h5',
        info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 10v6M12 7h.01',
      }
      return h('svg', {
        viewBox: '0 0 24 24', width: props.size || 16, height: props.size || 16,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, h('path', { d: paths[name] || paths.info }))
    }

    function Logo(props) {
      return h('img', {
        src: '/super-dsh/asset/trying-logo', alt: 'TRYING MORE INTERESTING',
        className: 'sd-logo', style: props.style,
      })
    }

    function Pill(props) {
      return h('span', { className: `sd-pill ${props.tone || ''}` }, props.children)
    }

    function Card(props) {
      return h('section', { className: `sd-card ${props.className || ''}` }, props.children)
    }

    function Kpi(props) {
      return h('div', { className: `sd-kpi ${props.tone || ''}` },
        h('div', { className: 'sd-kpi-label' }, props.label),
        h('div', { className: 'sd-kpi-value' }, props.value),
        props.sub ? h('div', { className: 'sd-kpi-sub' }, props.sub) : null)
    }

    function AlertList(props) {
      const alerts = props.alerts || []
      if (alerts.length === 0) {
        return h('div', { className: 'sd-quiet' }, h(Icon, { name: 'shield' }), ' 当前没有触发安全告警。')
      }
      return h('div', { className: 'sd-alerts' }, alerts.map((alert, index) => h('div', {
        key: `${alert.code}-${index}`, className: `sd-alert ${alert.level}`,
      }, h('div', { className: 'sd-alert-dot' }),
      h('div', null,
        h('div', { className: 'sd-alert-title' }, alert.title),
        h('div', { className: 'sd-alert-detail' }, alert.detail)))))
    }

    function SessionSelect(props) {
      const sessions = props.sessions || []
      return h('select', {
        className: 'sd-select', value: props.value || '', onChange: (event) => props.onChange(event.target.value),
      }, h('option', { value: '' }, '选择会话…'), sessions.map((session) => h('option', {
        key: session.id, value: session.id,
      }, `${session.title || shortId(session.id)} · ${shortId(session.id)}${session.indexed ? ' ✓' : ''}`)))
    }

    function Hero(props) {
      const data = props.data
      return h('div', { className: 'sd-hero' },
        h(Logo, { style: { width: 84, height: 88, objectFit: 'contain' } }),
        h('div', { className: 'sd-hero-copy' },
          h('div', { className: 'sd-brandrow' },
            h('h1', { className: 'sd-title' }, COPY.brand),
            h('span', { className: 'sd-series' }, COPY.series)),
          h('p', { className: 'sd-tagline' }, COPY.tagline),
          h('div', { className: 'sd-pills' },
            h(Pill, { tone: data?.powerShell?.ok ? 'good' : 'warn' },
              data?.powerShell?.ok ? `PowerShell ${data.powerShell.version}` : 'PowerShell 7 未就绪'),
            h(Pill, null, `档案 ${data?.indexes?.length ?? 0}`),
            h(Pill, null, `会话组 ${data?.groups?.length ?? 0}`),
            h(Pill, null, `今日 ${data?.usage?.today?.calls ?? 0} 次调用`))),
        h('div', { className: 'sd-hero-side' },
          h('div', { className: 'sd-version' }, `v${data?.version || '1.0.0'}`),
          h('div', { className: 'sd-hero-quote' }, '优先无损 · 分级读取 · 本地持久化')))
    }

    function SessionRow(props) {
      const session = props.session
      return h('tr', {
        className: 'sd-clickable', onClick: props.onOpen,
      },
      h('td', null,
        h('div', { className: 'sd-session-title' }, session.title || shortId(session.id)),
        h('div', { className: 'sd-dim sd-mono' }, shortId(session.id))),
      h('td', null, session.indexed ? `${session.chapters || 0} 章` : '未建档'),
      h('td', { className: 'sd-dim' }, fmtTime(session.updatedAt)),
      h('td', null, session.indexed
        ? h(Pill, { tone: session.degraded ? 'warn' : 'good' }, session.degraded ? '启发式' : '已索引')
        : h(Pill, null, '可整理')))
    }

    function LiveCard(props) {
      const live = props.live || {}
      const refresh = props.refresh
      const [busy, setBusy] = useState('')
      const toggle = async (key, value) => {
        setBusy(key)
        try {
          await apiPost({ action: key === 'compress' ? 'setLiveCompress' : 'setLiveDedupe', enabled: value })
          await refresh?.()
        } catch (error) { alert(String(error?.message ?? error)) }
        setBusy('')
      }
      const pct = Math.round((live.savedPercent || 0) * 100)
      return h(Card, { className: 'sd-important' },
        h('div', { className: 'sd-card-head' },
          h('div', null,
            h('div', { className: 'sd-eyebrow' }, 'LIVE TOOL SAVER'),
            h('h2', null, '工具输出实时压缩')),
          h('div', { className: 'sd-inline' },
            h(Pill, { tone: live.enabled ? 'good' : '' }, live.enabled ? '压缩开启' : '压缩关闭'),
            h(Pill, { tone: live.dedupe ? 'good' : '' }, live.dedupe ? '去重开启' : '去重关闭'))),
        h('p', { className: 'sd-dim' }, '只处理当前轮的大块工具输出：先落盘原文，再给模型带取回路径的精简版。错误输出、read、super_context、super_expand 不压；不重写历史，保护缓存。'),
        live.enabled ? h('div', { className: 'sd-kpis sd-kpis-three' },
          h(Kpi, { label: '压缩 / 去重', value: `${fmtInt(live.compressions)} / ${fmtInt(live.dedupes)}`, sub: `${fmtSize(live.bytesBefore)} → ${fmtSize(live.bytesAfter)}` }),
          h(Kpi, { label: '实时节省', value: fmtSize(live.savedBytes), sub: `${pct}% · 约 ${fmtInt(live.avoidedTokens)} token` }),
          h(Kpi, { label: '最近命中', value: live.recent?.[0]?.tool || '—', sub: live.recent?.[0]?.detail || '等待下一次大输出' })) : null,
        live.enabled && live.byTool?.length ? h('div', { className: 'sd-live-tools' }, live.byTool.slice(0, 6).map((row) =>
          h('span', { key: row.tool, className: 'sd-live-tool' }, `${row.tool} · ${fmtSize(row.saved)}`))) : null,
        h('div', { className: 'sd-inline', style: { marginTop: 10 } },
          h('button', { className: 'sd-btn', disabled: busy === 'compress', onClick: () => toggle('compress', !live.enabled) }, live.enabled ? '关闭实时压缩' : '开启实时压缩'),
          h('button', { className: 'sd-btn ghost', disabled: busy === 'dedupe', onClick: () => toggle('dedupe', !live.dedupe) }, live.dedupe ? '关闭去重' : '开启去重'),
          h('span', { className: 'sd-dim', style: { fontSize: 10 } }, '大输出可用 super_expand 取回原文')))
    }

    function OverviewTab(props) {
      const data = props.data
      const setTab = props.setTab
      const select = props.select
      const today = data?.usage?.today || {}
      const indexes = data?.indexes || []
      const groups = data?.groups || []
      const sessions = data?.sessions || []
      const chapters = indexes.reduce((sum, item) => sum + (item.chapters || 0), 0)
      const alerts = data?.usage?.alerts || []
      const cache = data?.usage?.cache || {}
      const alertsCard = alerts.length > 0
        ? h(Card, { className: 'sd-alert-card' },
          h('div', { className: 'sd-card-head' },
            h('h2', null, '需要你留意的信号'),
            h(Pill, { tone: 'warn' }, `${alerts.length} 条`)),
          h(AlertList, { alerts }))
        : null
      const groupsBody = groups.length === 0
        ? h('div', { className: 'sd-empty' },
          '还没有关联组。把两个以上会话连起来，让 AI 共享它们的目录与摘要。',
          h('button', { className: 'sd-btn', onClick: () => setTab('agent') }, '创建关联组'))
        : h('div', { className: 'sd-group-mini' }, groups.slice(0, 4).map((group) => h('button', {
          key: group.id, className: 'sd-group-mini-row', onClick: () => setTab('agent'),
        },
        h(Icon, { name: 'link' }),
        h('span', null, group.name),
        h('span', { className: 'sd-dim' }, `${group.members?.length || 0} 个会话`))))
      return h('div', { className: 'sd-stack' },
        h(Hero, { data }),
        h('div', { className: 'sd-kpis' },
          h(Kpi, {
            label: '今日 API 精确', value: fmtMoney(today.costUsd),
            sub: `${today.calls || 0} 次调用 · ${fmtInt((today.input || 0) + (today.cacheRead || 0) + (today.cacheWrite || 0) + (today.output || 0))} tokens`,
            tone: (today.costUsd || 0) > 0 ? 'accent' : '',
          }),
          h(Kpi, { label: '平台缓存折扣', value: fmtMoney(cache.platformDiscountUsd ?? cache.savingsUsd), sub: `DeepSeek 缓存体系带来 · 命中 ${((cache.hitRate || 0) * 100).toFixed(1)}% · 不计入插件节省` }),
          h(Kpi, { label: '已建档会话', value: String(indexes.length), sub: `${chapters} 个章节 · 自动索引${data?.settings?.autoIndex ? '开启' : '关闭'}` }),
          h(Kpi, { label: 'Super Agent', value: String(groups.length), sub: '跨会话共享目录与摘要' }),
          h(Kpi, {
            label: 'PowerShell', value: data?.powerShell?.ok ? data.powerShell.version : '5.1',
            sub: data?.powerShell?.ok ? '内置 pwsh 已使用 7.x' : '建议升级到 PowerShell 7',
          })),
        h(LiveCard, { live: data?.live, refresh: props.refresh }),
        alertsCard,
        h('div', { className: 'sd-two-col' },
          h(Card, null,
            h('div', { className: 'sd-card-head' },
              h('h2', null, '最近会话'),
              h('button', { className: 'sd-btn ghost', onClick: () => setTab('context') }, '打开上下文档案', h(Icon, { name: 'chevron', size: 14 }))),
            h('div', { className: 'sd-table-wrap' }, h('table', { className: 'sd-table' },
              h('thead', null, h('tr', null, h('th', null, '会话'), h('th', null, '章节'), h('th', null, '更新时间'), h('th', null, '状态'))),
              h('tbody', null, sessions.slice(0, 8).map((session) => h(SessionRow, {
                key: session.id, session, onOpen: () => { select(session.id); setTab('context') },
              })))))),
          h(Card, null,
            h('div', { className: 'sd-card-head' }, h('h2', null, 'Super Agent 关联')),
            groupsBody)),
        h('div', { className: 'sd-note' },
          h(Icon, { name: 'info' }),
          h('span', null, 'Super DSH 的档案是“派生缓存”：所有摘要都可用原文回查。项目摘要 → 目录 → 章节摘要 → 关键命令/回答 → 原文，按需读取，不把整段历史重复塞回上下文。')))
    }

    function ChapterView(props) {
      const chapter = props.chapter
      return h('div', { className: 'sd-chapter-body' },
        h('div', { className: 'sd-chapter-summary' }, chapter.summary?.summary || '（暂无摘要）'),
        chapter.summary?.keyPoints?.length ? h('div', { className: 'sd-subhead' }, '关键点') : null,
        chapter.summary?.keyPoints?.length ? h('ul', { className: 'sd-points' }, chapter.summary.keyPoints.map((point, index) => h('li', { key: index }, point))) : null,
        chapter.summary?.commands?.length ? h('div', { className: 'sd-subhead' }, '重要命令') : null,
        chapter.summary?.commands?.length ? h('div', { className: 'sd-code-list' }, chapter.summary.commands.map((command, index) => h('div', { className: 'sd-code-row', key: index },
          h('code', null, command.text),
          command.why ? h('span', { className: 'sd-dim' }, command.why) : null))) : null,
        chapter.summary?.answers?.length ? h('div', { className: 'sd-subhead' }, '重要回答（原文摘录）') : null,
        chapter.summary?.answers?.length ? h('div', { className: 'sd-quotes' }, chapter.summary.answers.map((answer, index) => h('blockquote', { key: index },
          answer.quote, answer.why ? h('cite', null, answer.why) : null))) : null,
        h('div', { className: 'sd-chapter-actions' },
          h('button', { className: 'sd-btn ghost', onClick: () => props.onRead(chapter) }, h(Icon, { name: 'archive' }), ' 读取原文'),
          h('span', { className: 'sd-dim sd-mono' }, `seq ${chapter.fromSeq}–${chapter.toSeq} · T${chapter.fromTurn}–T${chapter.toTurn} · ${fmtInt(chapter.chars)} 字符`)))
    }

    function ContextTab(props) {
      const data = props.data
      const selected = props.selected
      const setSelected = props.setSelected
      const refresh = props.refresh
      const [openChapter, setOpenChapter] = useState('')
      const [chapterDetail, setChapterDetail] = useState(null)
      const [raw, setRaw] = useState(null)
      const [query, setQuery] = useState('')
      const [busy, setBusy] = useState('')
      const current = data?.current
      const sessions = data?.sessions || []
      const toc = current?.toc || []

      const doRefresh = async () => {
        if (!selected) return
        setBusy('refresh')
        try { await apiPost({ action: 'refresh', sessionId: selected, mode: 'full' }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const doRead = async (chapter, search) => {
        setBusy('read')
        try {
          const value = await apiPost({ action: 'read', sessionId: selected, fromSeq: search ? undefined : chapter?.fromSeq, toSeq: search ? undefined : chapter?.toSeq, query: search || undefined, limit: 30000 })
          setRaw(value)
        } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const toggleChapter = async (chapter) => {
        if (openChapter === chapter.id) {
          setOpenChapter('')
          setChapterDetail(null)
          return
        }
        setOpenChapter(chapter.id)
        setChapterDetail(null)
        try {
          const value = await apiPost({ action: 'chapter', sessionId: selected, chapterId: chapter.id })
          if (value.ok !== false && value.chapter) setChapterDetail(value.chapter)
        } catch (error) { alert(String(error.message || error)) }
      }

      return h('div', { className: 'sd-stack' },
        h('div', { className: 'sd-toolbar' },
          h(SessionSelect, { sessions, value: selected, onChange: (value) => { setSelected(value); setOpenChapter(''); setRaw(null) } }),
          h('button', { className: 'sd-btn primary', disabled: busy === 'refresh' || !selected, onClick: doRefresh }, h(Icon, { name: 'refresh' }), busy === 'refresh' ? ' 正在整理（会调用 AI）' : ' 重建档案'),
          h('div', { className: 'sd-toolbar-spacer' }),
          h('div', { className: 'sd-search' },
            h(Icon, { name: 'search' }),
            h('input', { placeholder: '搜索摘要 / 命令 / 原文', value: query, onChange: (event) => setQuery(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter') doRead(null, query) } }),
            h('button', { className: 'sd-btn ghost', onClick: () => doRead(null, query), disabled: !query }, '搜索'))),
        !selected ? h(Card, null, h('div', { className: 'sd-empty' }, '选择一个会话，查看它的分层上下文档案。')) : null,
        selected && !current?.indexed ? h(Card, { className: 'sd-empty-card' },
          h('h2', null, '这个会话还没有档案'),
          h('p', { className: 'sd-dim' }, '建立档案会调用当前模型，把对话整理为项目摘要、目录和章节摘要。首次整理长会话可能需要一点时间。'),
          h('button', { className: 'sd-btn primary', onClick: doRefresh, disabled: busy === 'refresh' }, busy === 'refresh' ? '正在整理…' : '建立档案（调用 AI）')) : null,
        current?.indexed ? h('div', { className: 'sd-stack' },
          current.degraded ? h('div', { className: 'sd-banner warn' }, h(Icon, { name: 'info' }), ' 本次整理有部分内容使用启发式摘要（AI 调用失败或预算暂停）。摘要可用但可能不如 AI 精细。') : null,
          current.sampled ? h('div', { className: 'sd-banner' }, h(Icon, { name: 'info' }), ` 会话很长，档案对中段做了时间线采样（省略约 ${fmtInt(current.omittedChars)} 字符）。原文仍完整保留，可按需读取。`) : null,
          h(Card, { className: 'sd-project-card' },
            h('div', { className: 'sd-card-head' },
              h('div', null, h('div', { className: 'sd-eyebrow' }, 'FULL SUMMARY'), h('h2', null, current.project?.title || current.title)),
              h('div', { className: 'sd-inline' },
                h(Pill, { tone: current.degraded ? 'warn' : 'good' }, current.degraded ? '部分启发式' : 'AI 档案'),
                h(Pill, null, `${current.stats?.chapters || toc.length} 章`),
                h(Pill, null, `${fmtInt(current.stats?.chars || 0)} 字符`),
                current.compression ? h(Pill, { tone: 'good' }, `档案压缩 ${Math.round(current.compression.ratio * 100)}%`) : null)),
            h('p', { className: 'sd-summary' }, current.project?.summary || '暂无全文摘要。'),
            current.project?.keyPoints?.length ? h('div', { className: 'sd-keypoints' }, current.project.keyPoints.map((point, index) => h('div', { className: 'sd-keypoint', key: index }, h('span', { className: 'sd-num' }, String(index + 1).padStart(2, '0')), h('span', null, point)))) : null,
            current.group ? h('div', { className: 'sd-inline sd-dim' }, h(Icon, { name: 'link' }), ' 已加入 Super Agent 关联组') : null),
          h(Card, null,
            h('div', { className: 'sd-card-head' }, h('h2', null, '目录'), h('span', { className: 'sd-dim' }, '点击章节展开摘要；需要逐字证据时读取原文')),
            h('div', { className: 'sd-toc' }, toc.map((chapter, index) => h('div', { key: chapter.id, className: `sd-toc-item ${openChapter === chapter.id ? 'open' : ''}` },
              h('button', {
                className: 'sd-toc-head',
                onClick: () => toggleChapter(chapter),
              },
              h('span', { className: 'sd-chapter-index' }, String(index + 1).padStart(2, '0')),
              h('span', { className: 'sd-toc-title' }, chapter.title),
              h('span', { className: 'sd-toc-meta' }, `${chapter.id} · ${chapter.turns} · ${fmtInt(chapter.chars)} 字`),
              h(Icon, { name: 'chevron' })),
              openChapter === chapter.id
                ? chapterDetail
                  ? h(ChapterView, { chapter: chapterDetail, onRead: doRead })
                  : h('div', { className: 'sd-chapter-body sd-dim' }, '正在读取章节摘要…')
                : null))),
            toc.length === 0 ? h('div', { className: 'sd-empty' }, '档案里还没有章节摘要。') : null),
          raw ? h(Card, { className: 'sd-raw-card' },
            h('div', { className: 'sd-card-head' }, h('h2', null, '原文读取'), h('button', { className: 'sd-btn ghost', onClick: () => setRaw(null) }, h(Icon, { name: 'close' }), ' 收起')),
            h('div', { className: 'sd-dim' }, `共 ${fmtInt(raw.totalChars)} 字符${raw.truncated ? ` · 当前显示 ${fmtInt(raw.text?.length)} 字符` : ''}`),
            h('pre', { className: 'sd-pre' }, raw.text || '（没有匹配内容）')) : null) : null)
    }

    function GroupCard(props) {
      const group = props.group
      const open = props.onOpen
      const unlink = props.onUnlink
      const busy = props.busy
      return h(Card, { className: 'sd-group-card' },
        h('div', { className: 'sd-card-head' },
          h('div', null, h('div', { className: 'sd-eyebrow' }, 'SUPER AGENT'), h('h2', null, group.name)),
          h('div', { className: 'sd-inline' },
            h(Pill, null, `${group.members?.length || 0} 个会话`),
            h('button', { className: 'sd-btn ghost', onClick: open, disabled: busy }, busy ? '读取中…' : '共享目录'))),
        group.note ? h('p', { className: 'sd-dim' }, group.note) : null,
        h('div', { className: 'sd-group-members' }, (group.members || []).map((member) => h('div', {
          key: member.sessionId, className: 'sd-member',
        },
        h('div', null,
          h('div', { className: 'sd-member-title' }, member.title || shortId(member.sessionId)),
          h('div', { className: 'sd-dim sd-mono' }, shortId(member.sessionId))),
        h(Pill, { tone: member.indexed ? 'good' : 'warn' }, member.indexed ? `${member.chapters || 0} 章` : '未建档'),
        h('button', { className: 'sd-btn tiny ghost', onClick: () => unlink(member.sessionId) }, '移出')))),
        group.sharedSummary
          ? h('details', { className: 'sd-details' },
            h('summary', null, '查看联合摘要'),
            h('pre', { className: 'sd-pre small' }, group.sharedSummary))
          : null)
    }

    function GroupView(props) {
      const view = props.view
      return h(Card, { className: 'sd-group-view' },
        h('div', { className: 'sd-card-head' },
          h('h2', null, `共享目录 · ${view.name}`),
          h('button', { className: 'sd-btn ghost', onClick: props.onClose }, h(Icon, { name: 'close' }), ' 关闭')),
        h('p', { className: 'sd-dim' }, '组内所有已建档章节。AI 可以先读联合目录，再按 sessionId + chapterId 精确读取。'),
        h('div', { className: 'sd-toc' }, (view.toc || []).map((item) => h('div', {
          className: 'sd-toc-flat', key: `${item.sessionId}-${item.chapterId}`,
        },
        h('span', { className: 'sd-chapter-index' }, item.chapterId),
        h('div', null,
          h('div', { className: 'sd-toc-title' }, item.title),
          h('div', { className: 'sd-dim' }, `${item.sessionTitle || shortId(item.sessionId)} · ${item.summary || ''}`))))))
    }

    function AgentTab(props) {
      const data = props.data
      const refresh = props.refresh
      const [name, setName] = useState('')
      const [note, setNote] = useState('')
      const [checked, setChecked] = useState([])
      const [busy, setBusy] = useState('')
      const [view, setView] = useState(null)
      const sessions = data?.sessions || []
      const groups = data?.groups || []
      const toggle = (id) => setChecked((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : (prev.length >= 10 ? prev : [...prev, id]))
      const create = async () => {
        if (checked.length < 2) { alert('至少选择 2 个会话'); return }
        setBusy('create')
        try { await apiPost({ action: 'createGroup', name: name || `Super Agent ${groups.length + 1}`, members: checked, note }); setName(''); setNote(''); setChecked([]); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const openGroup = async (groupId) => {
        setBusy(groupId)
        try {
          // Group details travel through the same action surface as the tool.
          const response = await fetch(`${API}/action`, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'group', groupId }),
          })
          const value = await response.json()
          if (value.ok) setView(value.group)
          else alert(value.error || '读取关联组失败')
        } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const unlink = async (group, sessionId) => {
        try { await apiPost({ action: 'unlink', groupId: group.id, sessionId }); await refresh() } catch (error) { alert(String(error.message || error)) }
      }
      const picker = sessions.slice(0, 30).map((session) => h('label', {
        key: session.id, className: `sd-pick ${checked.includes(session.id) ? 'on' : ''}`,
      },
      h('input', { type: 'checkbox', checked: checked.includes(session.id), onChange: () => toggle(session.id) }),
      h('span', { className: 'sd-pick-title' }, session.title || shortId(session.id)),
      h('span', { className: 'sd-dim sd-mono' }, `${shortId(session.id)}${session.indexed ? ` · ${session.chapters}章` : ''}`)))
      return h('div', { className: 'sd-stack' },
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '创建 Super Agent 关联组'), h(Pill, null, '最多 10 个会话')),
          h('p', { className: 'sd-dim' }, '关联后，组内会话共享项目摘要、目录、章节摘要和重要命令；读取原文仍按会话隔离，不会把会话日志拼成一条假对话。'),
          h('div', { className: 'sd-form-row' },
            h('input', { className: 'sd-input', placeholder: '关联组名称，例如：KARDS 站点 · 全栈', value: name, onChange: (event) => setName(event.target.value) }),
            h('input', { className: 'sd-input', placeholder: '备注（可选）', value: note, onChange: (event) => setNote(event.target.value) }),
            h('button', { className: 'sd-btn primary', onClick: create, disabled: busy === 'create' }, h(Icon, { name: 'link' }), busy === 'create' ? ' 创建中…' : ' 创建关联组')),
          h('div', { className: 'sd-session-picker' }, picker)),
        groups.length === 0 ? h(Card, null, h('div', { className: 'sd-empty' }, '暂无关联组。')) : null,
        h('div', { className: 'sd-groups' }, groups.map((group) => h(GroupCard, {
          key: group.id, group,
          busy: busy === group.id,
          onOpen: () => openGroup(group.id),
          onUnlink: (sessionId) => unlink(group, sessionId),
        }))),
        view ? h(GroupView, { view, onClose: () => setView(null) }) : null)
    }

    function CallRow(props) {
      const call = props.call
      const session = call.sessionId
        ? shortId(call.sessionId)
        : call.purpose ? call.purpose.replace('super-dsh:', 'aux:') : '—'
      return h('tr', null,
        h('td', { className: 'sd-dim' }, fmtTime(call.ts)),
        h('td', { className: 'sd-mono' }, `${call.provider}/${call.model}`),
        h('td', { className: 'sd-mono sd-dim' }, session),
        h('td', { className: 'sd-num-cell' }, fmtInt(call.input)),
        h('td', { className: 'sd-num-cell sd-green' }, fmtInt(call.cacheRead)),
        h('td', { className: 'sd-num-cell' }, fmtInt(call.output)),
        h('td', null, call.priced ? fmtMoney(call.costUsd) : h('span', { className: 'sd-dim' }, '未配置')),
        h('td', null, h(Pill, { tone: call.status === 'ok' ? 'good' : 'warn' }, call.status || 'ok')))
    }

    function fmtRate(value) {
      const usd = Number(value) || 0
      const number = DISPLAY.currency === 'CNY' ? usd * DISPLAY.rate : usd
      if (number === 0) return '免费'
      return number < 0.01 ? number.toFixed(4) : number.toFixed(2)
    }
    function moneySymbol() { return DISPLAY.currency === 'CNY' ? '¥' : '$' }

    function PriceTable(props) {
      const rows = props.rows || []
      return h('div', { className: 'sd-table-wrap' }, h('table', { className: 'sd-table sd-price-table' },
        h('thead', null, h('tr', null,
          h('th', null, '模型'), h('th', null, `输入（未命中，${DISPLAY.currency}/1M）`), h('th', null, '缓存命中'),
          h('th', null, '缓存写'), h('th', null, '输出'), h('th', null, '上下文'))),
        h('tbody', null, rows.map((row) => h('tr', { key: row.key },
          h('td', null,
            h('div', { className: 'sd-session-title' }, row.label),
            h('div', { className: 'sd-dim sd-mono' }, `${row.provider}/${row.model}`)),
          h('td', { className: 'sd-num-cell' }, `${moneySymbol()}${fmtRate(row.input)}`),
          h('td', { className: 'sd-num-cell sd-green' }, `${moneySymbol()}${fmtRate(row.cacheRead)}`),
          h('td', { className: 'sd-num-cell' }, row.cacheWrite ? `${moneySymbol()}${fmtRate(row.cacheWrite)}` : '—'),
          h('td', { className: 'sd-num-cell' }, `${moneySymbol()}${fmtRate(row.output)}`),
          h('td', { className: 'sd-dim' }, fmtInt(row.contextWindow)))))))
    }

    function SecurityTab(props) {
      const data = props.data
      const refresh = props.refresh
      const usage = data?.usage || {}
      const today = usage.today || {}
      const cache = usage.cache || {}
      const [amount, setAmount] = useState('')
      const [note, setNote] = useState('')
      const [busy, setBusy] = useState('')
      const official = usage.official || {}
      const exact = data?.current?.exactUsage || usage.exact || null
      const ledgerUsage = data?.current?.ledgerUsage || null
      const priceTier = usage.priceNow?.tier || 'off-peak'
      useEffect(() => { if (official.amountUsd != null) setAmount(String(official.amountUsd)) }, [official.amountUsd])
      const saveOfficial = async () => {
        setBusy('official')
        try { await apiPost({ action: 'setOfficial', amountUsd: Number(amount), note }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const reset = async () => {
        if (!confirm('清空本地 API 用量账本？会话档案不会删除。')) return
        setBusy('reset')
        try { await apiPost({ action: 'resetUsage' }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const maxCalls = Math.max(1, ...(usage.series || []).map((item) => item.calls || 0))
      const officialBanner = official.gapUsd != null
        ? h('div', { className: `sd-banner ${official.gapUsd > 0.5 ? 'danger' : ''}` },
          h(Icon, { name: 'shield' }),
          ` 官方 ${fmtMoney(official.amountUsd, 2)} − 本地 ${fmtMoney(today.costUsd)} = `,
          h('b', null, `${official.gapUsd > 0 ? '+' : ''}${fmtMoney(official.gapUsd, 2)}`),
          official.gapUsd > 0.5
            ? '。差额偏大，请核对是否有未记录调用，并考虑轮换 API Key。'
            : '。差额在可解释范围内。')
        : null
      return h('div', { className: 'sd-stack' },
        h('div', { className: 'sd-kpis' },
          h(Kpi, { label: '今日花费（精确）', value: fmtMoney(today.costUsd), sub: `${today.calls || 0} 次调用 · ${priceTier === 'peak' ? '峰时价' : priceTier === 'off-peak' ? '谷时价' : '标准价'}`, tone: 'accent' }),
          h(Kpi, { label: '今日 Token', value: fmtInt(today.totalTokens), sub: `未缓存 ${fmtInt(today.input)} · 缓存命中 ${fmtInt(today.cacheRead)} · 输出 ${fmtInt(today.output)}` }),
          h(Kpi, { label: '平台缓存折扣', value: fmtMoney(cache.platformDiscountUsd ?? cache.savingsUsd), sub: `DeepSeek 缓存体系 · 命中 ${((cache.hitRate || 0) * 100).toFixed(1)}% · 非插件节省`, tone: 'accent' }),
          h(Kpi, { label: '7 天 / 30 天', value: fmtMoney(usage.week?.costUsd), sub: `30 天 ${fmtMoney(usage.month?.costUsd)} · ${usage.week?.calls || 0}/${usage.month?.calls || 0} 次` })),
        exact || ledgerUsage ? h(Card, null,
          h('div', { className: 'sd-card-head' },
            h('h2', null, '精确用量核对 · 软件自身 tokenUsage'),
            h(Pill, { tone: exact ? 'good' : 'warn' }, exact ? 'DSH 精确折叠' : '仅账本')),
          h('p', { className: 'sd-dim' }, 'DSH 的 tokenUsage 投影按每条 assistant 的 provider usage 精确折叠；下方同时列出本插件 llm/stream 账本。差额包含安装前历史、其他实例或未经过本插件的调用，不等于泄露。'),
          h('div', { className: 'sd-kpis sd-kpis-three' },
            h(Kpi, { label: 'DSH 精确 Token', value: exact ? fmtInt((exact.uncachedInputTokens || 0) + (exact.cacheReadTokens || 0) + (exact.cacheWriteTokens || 0) + (exact.outputTokens || 0)) : '—', sub: exact ? `未缓存 ${fmtInt(exact.uncachedInputTokens)} · 命中 ${fmtInt(exact.cacheReadTokens)} · 输出 ${fmtInt(exact.outputTokens)}` : '当前会话不是 live 状态' }),
            h(Kpi, { label: '本插件账本 Token', value: ledgerUsage ? fmtInt(ledgerUsage.totalTokens) : fmtInt(usage.exact?.ledgerTokens), sub: ledgerUsage ? `${ledgerUsage.calls} 次已观察调用` : `${usage.exact?.liveSessions || 0} 个 live 会话汇总` }),
            h(Kpi, { label: '差额', value: fmtInt((exact ? ((exact.uncachedInputTokens || 0) + (exact.cacheReadTokens || 0) + (exact.cacheWriteTokens || 0) + (exact.outputTokens || 0)) : (usage.exact?.totalTokens || 0)) - (ledgerUsage ? ledgerUsage.totalTokens : (usage.exact?.ledgerTokens || 0))), sub: '历史 / 未观察 / 其他实例' }))) : null,
        h(Card, { className: official.gapUsd != null && official.gapUsd > 0 ? 'sd-important' : '' },
          h('div', { className: 'sd-card-head' },
            h('h2', null, '官方账单核对 · 发现未记录调用'),
            h(Pill, { tone: official.gapUsd > 0.5 ? 'warn' : '' }, '本地账本 vs 官方账单')),
          h('p', { className: 'sd-dim' }, '本账本只能看到经过 DSH 的调用。若供应商官方账单高于这里，差额可能来自其他设备、其他程序复用密钥，或密钥泄露。填入官方今日消费即可自动比对。'),
          h('div', { className: 'sd-form-row' },
            h('input', { className: 'sd-input', type: 'number', step: '0.0001', min: '0', placeholder: '官方今日消费（USD）', value: amount, onChange: (event) => setAmount(event.target.value) }),
            h('input', { className: 'sd-input', placeholder: '备注，例如：DeepSeek 控制台 11/28', value: note, onChange: (event) => setNote(event.target.value) }),
            h('button', { className: 'sd-btn primary', onClick: saveOfficial, disabled: busy === 'official' }, busy === 'official' ? '保存中…' : '保存并比对'),
            h('button', { className: 'sd-btn ghost', onClick: async () => { try { await apiPost({ action: 'clearOfficial' }); await refresh() } catch (error) { alert(String(error.message || error)) } } }, '清除')),
          officialBanner),
        h(Card, null,
          h('div', { className: 'sd-card-head' },
            h('h2', null, '安全告警'),
            h('button', { className: 'sd-btn ghost', onClick: reset, disabled: busy === 'reset' }, '清空账本')),
          h(AlertList, { alerts: usage.alerts || [] })),
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '最近 24 小时调用'), h('span', { className: 'sd-dim' }, '按小时聚合 · 本地时间')),
          h('div', { className: 'sd-bars' }, (usage.series || []).map((item, index) => h('div', {
            className: 'sd-bar-col', key: index, title: `${item.label} · ${item.calls} 次 · ${fmtMoney(item.costUsd)}`,
          },
          h('div', { className: 'sd-bar-fill', style: { height: `${Math.max(3, Math.round((item.calls || 0) * 100 / maxCalls))}%` } }),
          h('span', null, item.label.slice(0, 2)))))),
        h(Card, null,
          h('div', { className: 'sd-card-head' },
            h('h2', null, '调用明细 · 精确分桶'),
            h('span', { className: 'sd-dim' }, '未缓存 / 缓存命中 / 输出 · 最近 80 条')),
          h('div', { className: 'sd-table-wrap' }, h('table', { className: 'sd-table' },
            h('thead', null, h('tr', null,
              h('th', null, '时间'), h('th', null, '模型'), h('th', null, '会话'),
              h('th', null, '未缓存'), h('th', null, '缓存命中'), h('th', null, '输出'),
              h('th', null, '费用'), h('th', null, '状态'))),
            h('tbody', null, (usage.recent || []).map((call, index) => h(CallRow, { key: index, call })))))),
        h(Card, null,
          h('div', { className: 'sd-card-head' },
            h('h2', null, '官方价目表 · USD / 1M tokens'),
            h('div', { className: 'sd-inline' },
              h(Pill, { tone: priceTier === 'peak' ? 'warn' : 'good' }, priceTier === 'peak' ? '当前峰时' : priceTier === 'off-peak' ? '当前谷时（5 折）' : '标准'),
              h('span', { className: 'sd-dim' }, '缓存命中单独计费，不按未命中价'))),
          h(PriceTable, { rows: usage.pricing || [] }),
          h('div', { className: 'sd-note', style: { marginTop: 10 } },
            h(Icon, { name: 'info' }),
            h('span', null, 'DeepSeek 峰时 01:00-04:00、06:00-10:00 UTC（周一至周五，中国法定节假日除外），谷时 5 折。价格来自 DeepSeek 官方页与 DSH pi-ai 官方目录；可在 lib/pricing.js 的 PRICE_BOOK 中维护。'))),
        h('div', { className: 'sd-note' },
          h(Icon, { name: 'info' }),
          h('span', null, '费用按 provider 返回的精确 usage 分桶计算：未缓存输入、缓存命中、缓存写入、输出分别乘对应单价；reasoning tokens 已包含在 output 中，不再重复计费。')))
    }

    function officialUsd(official) {
      return Number(official?.amountUsd) || 0
    }

    function ModeDock() {
      const [open, setOpen] = useState(false)
      const [data, error, refresh] = useDashboard('', 'all', 30000)
      const mode = data?.settings?.mode || 'auto'
      const current = COPY.modes.find((item) => item[0] === mode) || COPY.modes[0]
      const choose = async (id) => {
        setOpen(false)
        try { await apiPost({ action: 'setMode', mode: id }); await refresh() } catch (err) { alert(String(err?.message ?? err)) }
      }
      return h('div', { className: 'sd-modedock' },
        open ? h('div', { className: 'sd-mode-menu' },
          h('div', { className: 'sd-mode-menu-head' },
            h('div', { className: 'sd-eyebrow' }, 'SUPER DSH MODES'),
            h('div', { className: 'sd-dim', style: { fontSize: 10 } }, '模式只改变回答路径，不改变模型能力上限')),
          COPY.modes.map(([id, label, desc]) => h('button', {
            key: id, className: `sd-mode-item${id === mode ? ' active' : ''}`,
            onClick: () => choose(id), type: 'button',
          },
            h('span', { className: 'sd-mode-item-label' }, label),
            h('span', { className: 'sd-mode-item-desc' }, desc),
            id === mode ? h('span', { className: 'sd-mode-check' }, '✓') : null))) : null,
        h('button', {
          className: 'sd-mode-fab', type: 'button', title: '选择 Super DSH 工作模式',
          onClick: () => setOpen((value) => !value),
        },
          h('span', { className: 'sd-mode-dot' }),
          h('span', { className: 'sd-mode-name' }, current[1]),
          h('span', { className: 'sd-mode-caret' }, open ? '×' : '⌃')),
        error ? h('span', { className: 'sd-mode-error', title: error }, '!') : null)
    }
    function SettingsTab(props) {
      const data = props.data
      const refresh = props.refresh
      const [busy, setBusy] = useState('')
      const [output, setOutput] = useState('')
      const [contextLimit, setContextLimit] = useState('0')
      const [outputLimit, setOutputLimit] = useState('0')
      const [concurrency, setConcurrency] = useState('0')
      const [rate, setRate] = useState('7.1')
      const [autoFast, setAutoFast] = useState(true)
      const status = data?.powerShell || {}
      useEffect(() => {
        if (data?.settings?.maxContextTokens != null) setContextLimit(String(data.settings.maxContextTokens))
        if (data?.settings?.maxOutputTokens != null) setOutputLimit(String(data.settings.maxOutputTokens))
        if (data?.settings?.maxConcurrency != null) setConcurrency(String(data.settings.maxConcurrency))
        if (data?.settings?.usdCnyRate != null) setRate(String(data.settings.usdCnyRate))
        if (data?.settings?.autoFast != null) setAutoFast(Boolean(data.settings.autoFast))
      }, [data?.settings?.maxContextTokens, data?.settings?.maxOutputTokens, data?.settings?.maxConcurrency, data?.settings?.usdCnyRate, data?.settings?.autoFast])
      const setAuto = async () => {
        setBusy('auto')
        try { await apiPost({ action: 'setAutoIndex', enabled: !data?.settings?.autoIndex }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const saveLimits = async () => {
        setBusy('limits')
        try {
          await apiPost({
            action: 'setLimits',
            maxContextTokens: Number(contextLimit) || 0,
            maxOutputTokens: Number(outputLimit) || 0,
            maxConcurrency: Number(concurrency) || 0,
            usdCnyRate: Number(rate) || 7.1,
          })
          await refresh()
        } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const runAutoTune = async () => {
        setBusy('autotune')
        try { await apiPost({ action: 'autoTune' }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const toggleAutoTune = async () => {
        setBusy('autotune-toggle')
        try { await apiPost({ action: 'setAutoTune', enabled: !data?.settings?.autoTune }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const setCardMode = async (event) => {
        setBusy('card-mode')
        try { await apiPost({ action: 'setContextCardMode', mode: event.target.value }); await refresh() } catch (error) { alert(String(error.message || error)) }
        setBusy('')
      }
      const auto = data?.autoTune || {}
      const scope = props.scope || 'current'
      const setScope = props.setScope || (() => {})
      const install = async () => {
        if (!confirm('将通过 winget 安装/升级 PowerShell 7。这会修改系统软件，可能需要管理员确认。继续？')) return
        setBusy('install')
        setOutput('正在调用 winget，请稍候…')
        try {
          const value = await apiPost({ action: 'installPwsh' })
          setOutput(`${value.output || ''}\n${value.status?.version ? `检测到 PowerShell ${value.status.version}` : '安装后仍未检测到 PowerShell 7，请手动安装。'}`)
          await refresh()
        } catch (error) { setOutput(String(error.message || error)) }
        setBusy('')
      }
      return h('div', { className: 'sd-stack' },
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '数据显示范围'), h(Pill, { tone: scope === 'current' ? 'good' : '' }, scope === 'current' ? '跟随当前对话' : '全部对话')),
          h('p', { className: 'sd-dim' }, '切换对话时默认只显示当前这次对话的费用、Token、档案和对比。选择“全部对话”后，总览、API 安全与对比展示整机所有会话的汇总。'),
          h('div', { className: 'sd-segment' },
            h('button', { className: scope === 'current' ? 'active' : '', onClick: () => setScope('current') }, '仅当前对话'),
            h('button', { className: scope === 'all' ? 'active' : '', onClick: () => setScope('all') }, '全部对话'))),
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '简单任务自动加速'), h(Pill, { tone: autoFast ? 'good' : '' }, autoFast ? '开启' : '关闭')),
          h('p', { className: 'sd-dim' }, '识别到单步问答、短事实、短文案或格式转换时，自动使用低推理并提示模型直接回答；不降低输出上限，不改变复杂任务路径。'),
          h('button', {
            className: `sd-btn ${autoFast ? 'ghost' : 'primary'}`,
            onClick: async () => {
              try { await apiPost({ action: 'setAutoFast', enabled: !autoFast }); setAutoFast(!autoFast); await refresh() } catch (error) { alert(String(error?.message ?? error)) }
            },
          }, autoFast ? '关闭自动加速' : '开启自动加速')),
        h(Card, { className: 'sd-important' },
          h('div', { className: 'sd-card-head' },
            h('div', null,
              h('div', { className: 'sd-eyebrow' }, 'AUTO TUNE'),
              h('h2', null, '本机最佳省 Token 设置')),
            h('div', { className: 'sd-inline' },
              h(Pill, { tone: data?.settings?.autoTune ? 'good' : '' }, data?.settings?.autoTune ? '自动生效' : '已关闭'),
              h(Pill, null, auto.applied ? '已应用' : '待应用'))),
          h('p', { className: 'sd-dim' }, '根据本机 CPU / 内存 / 磁盘、DSH 当前模型上下文、会话规模与缓存命中，自动选择：是否索引、章节大小、采样上限、调用次数、索引模型和低推理强度。目标是让“省下的读取 Token”大于“索引成本”。'),
          h('div', { className: 'sd-setting-row' },
            h('div', null,
              h('div', { className: 'sd-setting-title' }, '自动为本机调优'),
              h('div', { className: 'sd-dim' }, '关闭后保留你手动选择的设置；重新打开会立即重新计算。')),
            h('button', { className: `sd-switch ${data?.settings?.autoTune ? 'on' : ''}`, onClick: toggleAutoTune, disabled: busy === 'autotune-toggle', role: 'switch', 'aria-checked': Boolean(data?.settings?.autoTune) }, h('span'))),
          h('div', { className: 'sd-form-row' },
            h('button', { className: 'sd-btn primary', onClick: runAutoTune, disabled: busy === 'autotune' }, busy === 'autotune' ? '计算中…' : '立即重新计算并应用'),
            h('select', { className: 'sd-select', value: data?.settings?.contextCardMode || 'minimal', onChange: setCardMode, disabled: busy === 'card-mode' },
              h('option', { value: 'minimal' }, '档案卡：固定最小（最省缓存）'),
              h('option', { value: 'summary' }, '档案卡：注入摘要（更主动）'),
              h('option', { value: 'off' }, '档案卡：关闭（完全按需）'))),
          h('ul', { className: 'sd-points sd-reasons' }, (auto.reasons || []).map((reason, index) => h('li', { key: index }, reason))),
          h('dl', { className: 'sd-dl' },
            h('dt', null, '索引模型'), h('dd', { className: 'sd-mono' }, data?.settings?.indexModel || '跟随当前默认模型'),
            h('dt', null, '推理强度'), h('dd', null, data?.settings?.indexReasoningEffort || 'low'),
            h('dt', null, '单次最多 AI 调用'), h('dd', null, String(data?.settings?.maxChapterCalls ?? '—')),
            h('dt', null, 'read 默认上限'), h('dd', null, `${fmtInt(data?.settings?.readLimit)} 字符`))),
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '上下文索引'), h(Pill, { tone: data?.settings?.autoIndex ? 'good' : '' }, data?.settings?.autoIndex ? '自动' : '手动')),
          h('div', { className: 'sd-setting-row' },
            h('div', null, h('div', { className: 'sd-setting-title' }, '回合结束后自动整理'), h('div', { className: 'sd-dim' }, '每个 turn/end 后延迟约 12 秒增量整理；新内容不足阈值会跳过，避免频繁调用。')),
            h('button', { className: `sd-switch ${data?.settings?.autoIndex ? 'on' : ''}`, onClick: setAuto, disabled: busy === 'auto', role: 'switch', 'aria-checked': Boolean(data?.settings?.autoIndex) }, h('span'))),
          h('div', { className: 'sd-form-row' },
            h('input', { className: 'sd-input', type: 'number', min: '0', step: '1000', value: contextLimit, onChange: (event) => setContextLimit(event.target.value), placeholder: '上下文 tokens（0 = 平台最大）' }),
            h('input', { className: 'sd-input', type: 'number', min: '0', step: '1000', value: outputLimit, onChange: (event) => setOutputLimit(event.target.value), placeholder: '输出 tokens（0 = 平台最大）' }),
            h('input', { className: 'sd-input', type: 'number', min: '0', step: '1', value: concurrency, onChange: (event) => setConcurrency(event.target.value), placeholder: '并发（0 = 平台最高）' }),
            h('input', { className: 'sd-input', type: 'number', min: '0.01', step: '0.01', value: rate, onChange: (event) => setRate(event.target.value), placeholder: 'USD→CNY 汇率' }),
            h('button', { className: 'sd-btn primary', onClick: saveLimits, disabled: busy === 'limits' }, busy === 'limits' ? '保存中…' : '保存上下文/输出/并发')),
          h('p', { className: 'sd-dim', style: { fontSize: 10.5, margin: '6px 0 0' } }, '留空或填 0 = 使用该模型的平台最高输出、最大上下文、最高并发；这不是预算限制。'),
          h('dl', { className: 'sd-dl' },
            h('dt', null, '章节目标大小'), h('dd', null, `${fmtInt(data?.settings?.chapterChars)} 字符`),
            h('dt', null, '单会话采样上限'), h('dd', null, `${fmtInt(data?.settings?.maxSessionChars)} 字符`),
            h('dt', null, '索引模型'), h('dd', null, data?.settings?.indexModel || '跟随当前默认模型'),
            h('dt', null, '数据目录'), h('dd', { className: 'sd-mono' }, data?.dataDir || '—'))),
        h(Card, { className: status.ok ? '' : 'sd-important' },
          h('div', { className: 'sd-card-head' }, h('h2', null, 'PowerShell 7 · 替代 5.1'), h(Pill, { tone: status.ok ? 'good' : 'warn' }, status.ok ? '已就绪' : '需要安装')),
          h('p', { className: 'sd-dim' }, '优先使用插件自带的便携运行时（数据目录下 runtime/pwsh/7.7.0），再尝试 C:\\Program Files\\PowerShell\\7、PATH 和 Windows PowerShell 5.1。安装 7 后无需改任何工具调用；插件会把 Host 进程的执行器重新绑定到 7.x。'),
          h('dl', { className: 'sd-dl' },
            h('dt', null, '当前解析'), h('dd', { className: 'sd-mono' }, status.path || '—'),
            h('dt', null, '版本'), h('dd', null, status.version || '—'),
            h('dt', null, '内置工具将使用'), h('dd', { className: 'sd-mono' }, status.builtinWillUse || '—'),
            h('dt', null, '建议'), h('dd', null, status.recommendation || '—')),
          h('div', { className: 'sd-form-row' },
            h('button', { className: 'sd-btn primary', onClick: install, disabled: busy === 'install' }, h(Icon, { name: 'terminal' }), busy === 'install' ? ' 安装中…' : ' 安装 / 升级 PowerShell 7'),
            h('button', { className: 'sd-btn ghost', onClick: () => refresh() }, '重新检测')),
          output ? h('pre', { className: 'sd-pre small' }, output) : null),
        h(Card, null,
          h('div', { className: 'sd-card-head' }, h('h2', null, '持久化'), h(Pill, null, '自动')),
          h('p', { className: 'sd-dim' }, '档案、关联组、用量账本、开关全部保存在数据目录的 JSON 文件中。插件升级和 DSH 重启不会丢失；删除档案只影响缓存，不影响会话日志。'),
          h('div', { className: 'sd-path-row' }, h('code', null, data?.dataDir || '—'))))
    }

    function AboutTab() {
      return h('div', { className: 'sd-stack' },
        h(Card, { className: 'sd-about' },
          h('div', { className: 'sd-about-head' }, h(Logo, { style: { width: 92, height: 96, objectFit: 'contain' } }),
            h('div', null, h('h2', null, 'Super DSH'), h('div', { className: 'sd-series' }, COPY.series), h('p', { className: 'sd-dim' }, '为 DeepSeek Harness 提供的超长上下文、多会话协作与 API 安全插件。'))),
          h('p', null, '本插件把长对话整理成“全文摘要 → 目录 → 章节摘要 → 重要命令/回答 → 原文”的分层档案，优先无损，按需读取。多个会话可以建立 Super Agent 关联组，共享目录与摘要，但不把原文混成一条假对话。'),
          h('ul', { className: 'sd-points' },
            h('li', null, '分层上下文：项目摘要、关键点、章节、命令、回答、精确 seq 回查。'),
            h('li', null, 'Super Agent：2–10 个会话共享目录与摘要，支持联合读取。'),
            h('li', null, 'API 安全：调用数、Token、费用、小时突增、官方账单差额与未记录调用提示。'),
            h('li', null, 'PowerShell 7：检测并一键安装，替代 Windows PowerShell 5.1。'),
            h('li', null, '持久化：$DSH_HOME/super-dsh 下的 JSON 缓存与账本。')),
          h('div', { className: 'sd-about-links' },
            h('a', { href: 'https://github.com/thepgl114514/super-dsh', target: '_blank', rel: 'noreferrer' }, 'GitHub 仓库'),
            h('span', { className: 'sd-dim' }, 'MIT License'),
            h('span', { className: 'sd-dim' }, 'TRYING 系列 · 公益项目'))),
        h(Card, { className: 'sd-donate' },
          h('div', { className: 'sd-card-head' }, h('h2', null, '赞赏码'), h(Pill, { tone: 'warn' }, '仅 1–6 元')),
          h('div', { className: 'sd-donate-grid' },
            h('img', { src: '/super-dsh/asset/reward', alt: '赞赏码', className: 'sd-qr' }),
            h('div', null,
              h('p', { className: 'sd-donate-text' }, '因为本项目有 AI 参与，且为无盈利性公益项目，故设此赞赏码用于补贴 Token 费用。赞赏码本意为回归成本，所以仅设 1 至 6 元小额赞赏。在确保自身经济实力的情况下进行赞助。'),
              h('p', { className: 'sd-dim' }, '赞赏完全自愿，不影响任何功能。二维码只出现在本控制台，不进入 README 或推广页。')))),
        h('div', { className: 'sd-note' }, h(Icon, { name: 'info' }), h('span', null, 'Super DSH 不是 DeepSeek 官方产品，也不修改模型权重或供应商计费。它是 DeepSeek Harness 的本地插件。')))
    }

    function ConsoleBody(props) {
      const [tab, setTab] = useState('overview')
      const currentSessionId = useCurrentSessionId(props)
      const [selected, setSelected] = useState('')
      const [scope, setScopeState] = useState(() => {
        try { return localStorage.getItem('super-dsh.scope') === 'all' ? 'all' : 'current' } catch { return 'current' }
      })
      const [currency, setCurrency] = useState(DISPLAY.currency)
      const [data, error, refresh] = useDashboard(selected, scope, 5000)
      useEffect(() => {
        if (currentSessionId) setSelected(currentSessionId)
      }, [currentSessionId])
      useEffect(() => {
        if (!selected && data?.sessions?.length) setSelected(data.sessions[0].id)
      }, [data, selected])
      useEffect(() => {
        DISPLAY.rate = Number(data?.settings?.usdCnyRate) || 7.1
      }, [data?.settings?.usdCnyRate])
      const setScope = (next) => {
        setScopeState(next)
        try { localStorage.setItem('super-dsh.scope', next) } catch {}
      }
      const toggleCurrency = () => {
        const next = currency === 'USD' ? 'CNY' : 'USD'
        DISPLAY.currency = next
        setCurrency(next)
      }
      const select = (id) => { setSelected(id); setTab('context') }
      return h('div', { className: 'sd-console' },
        h('header', { className: 'sd-console-head' },
          h('div', { className: 'sd-head-brand' },
            h(Logo, { style: { width: 42, height: 44, objectFit: 'contain' } }),
            h('div', null, h('div', { className: 'sd-head-title' }, COPY.brand), h('div', { className: 'sd-head-sub' }, COPY.series))),
          h('nav', { className: 'sd-tabs' }, COPY.tabs.map(([id, label]) => h('button', {
            key: id, className: `sd-tab ${tab === id ? 'active' : ''}`, onClick: () => setTab(id),
          }, label))),
          h('div', { className: 'sd-head-actions' },
            h('button', {
              className: 'sd-currency', type: 'button', onClick: toggleCurrency,
              title: `USD → CNY ${DISPLAY.rate}`,
            }, currency === 'USD' ? '$ USD' : '¥ CNY'),
            error ? h(Pill, { tone: 'warn' }, '连接异常') : null,
            h('button', { className: 'sd-icon-btn', title: COPY.close, onClick: () => bus.set(false) }, h(Icon, { name: 'close', size: 18 })))),
        h('div', { className: 'sd-console-body' },
          error ? h('div', { className: 'sd-banner danger' }, h(Icon, { name: 'info' }), ` ${error}。请确认 Host 半已加载，并刷新页面。`) : null,
          !data ? h('div', { className: 'sd-loading' }, COPY.loading) : null,
          data && tab === 'overview' ? h(OverviewTab, { data, setTab, select, refresh }) : null,
          data && tab === 'context' ? h(ContextTab, { data, selected, setSelected, refresh }) : null,
          data && tab === 'agent' ? h(AgentTab, { data, refresh }) : null,
          data && tab === 'security' ? h(SecurityTab, { data, refresh }) : null,
          data && tab === 'settings' ? h(SettingsTab, { data, refresh, scope, setScope }) : null,
          data && tab === 'about' ? h(AboutTab) : null),
        h('footer', { className: 'sd-console-foot' },
          h('span', null, 'Super DSH · 本地优先 · 档案可回查'),
          h('span', { className: 'sd-dim' }, 'TRYING 系列 · TRY MORE INTERESTING')))
    }

    function ConsoleHost(props) {
      const [open] = useBusOpen()
      useEffect(() => {
        if (!open) return
        const onKey = (event) => { if (event.key === 'Escape') bus.set(false) }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [open])
      if (!open) return null
      return h('div', { className: 'sd-overlay', role: 'presentation', onMouseDown: (event) => { if (event.target === event.currentTarget) bus.set(false) } },
        h('div', { className: 'sd-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Super DSH 控制台' }, h(ConsoleBody, props)))
    }

    function SettingsSection(props) {
      return h('div', { className: 'sd-embedded' }, h(ConsoleBody, props))
    }

    function ComposerStrip(props) {
      const currentSessionId = useCurrentSessionId(props)
      const [data] = useDashboard(currentSessionId, 'current', 20000)
      const today = data?.usage?.today || {}
      const status = data?.powerShell
      const chapters = (data?.indexes || []).reduce((sum, item) => sum + (item.chapters || 0), 0)
      return h('button', {
        className: 'sd-strip', type: 'button', onClick: () => bus.set(true),
        title: '打开 Super DSH 控制台',
      },
      h('span', { className: 'sd-strip-dot' }),
      h('span', { className: 'sd-strip-brand' }, 'Super DSH'),
      h('span', { className: 'sd-strip-sep' }),
      h('span', null, fmtMoney(today.costUsd)),
      h('span', { className: 'sd-strip-sep' }),
      h('span', null, `${today.calls || 0} 次`),
      h('span', { className: 'sd-strip-sep' }),
      h('span', null, `${chapters} 章`),
      status ? h('span', { className: `sd-strip-ps ${status.ok ? 'ok' : 'warn'}` }, status.ok ? `PS ${status.major}` : 'PS 5.1') : null)
    }

    const CSS = `
.sd-strip{display:inline-flex;align-items:center;gap:8px;height:24px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:1;cursor:pointer;white-space:nowrap;max-width:100%}
.sd-strip:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-hover)}
.sd-strip-dot{width:6px;height:6px;border-radius:50%;background:#f26522;box-shadow:0 0 0 3px color-mix(in srgb,#f26522 16%,transparent);flex:none}
.sd-strip-brand{font-weight:650;color:var(--dsw-alias-label-primary)}
.sd-strip-sep{width:1px;height:10px;background:var(--dsw-alias-border-l1);flex:none}
.sd-strip-ps{font-weight:600}.sd-strip-ps.ok{color:var(--dsw-alias-state-success-primary)}.sd-strip-ps.warn{color:var(--dsw-alias-state-warn-primary)}
.sd-modedock{position:fixed;right:18px;bottom:18px;z-index:9000;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:auto}
.sd-mode-fab{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px rgba(0,0,0,.22);font:inherit;font-size:11.5px;font-weight:650;cursor:pointer}
.sd-mode-fab:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sd-mode-dot{width:7px;height:7px;border-radius:50%;background:#f26522;box-shadow:0 0 0 3px color-mix(in srgb,#f26522 18%,transparent)}
.sd-mode-caret{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1}
.sd-mode-menu{width:286px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-base);box-shadow:0 18px 50px rgba(0,0,0,.28)}
.sd-mode-menu-head{padding:2px 4px 9px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:7px}
.sd-mode-item{display:grid;grid-template-columns:54px 1fr 14px;align-items:center;gap:6px;width:100%;padding:8px 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer}
.sd-mode-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sd-mode-item.active{background:color-mix(in srgb,#f26522 12%,transparent);color:var(--dsw-alias-label-primary)}
.sd-mode-item-label{font-size:11px;font-weight:700;color:var(--dsw-alias-label-primary)}
.sd-mode-item-desc{font-size:9px;color:var(--dsw-alias-label-tertiary);line-height:1.25}
.sd-mode-check{color:#f26522;font-weight:800;text-align:right}
.sd-mode-error{font-size:9px;color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-bg-base);border-radius:50%;width:14px;height:14px;display:grid;place-items:center;position:absolute;right:-4px;top:-4px}
.sd-overlay{position:fixed;inset:0;z-index:2147482000;background:var(--dsw-alias-bg-mask-1,rgba(15,17,21,.52));display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;backdrop-filter:blur(2px)}
.sd-dialog{width:min(1080px,96vw);height:min(820px,92vh);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:16px;box-shadow:0 24px 80px rgba(0,0,0,.28);overflow:hidden;display:flex;flex-direction:column}
.sd-embedded{max-width:1080px;margin:0 auto}
.sd-console{display:flex;flex-direction:column;height:100%;min-height:0;font-size:13px;color:var(--dsw-alias-label-primary)}
.sd-console-head{display:flex;align-items:center;gap:16px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:none}
.sd-head-brand{display:flex;align-items:center;gap:10px;min-width:210px}
.sd-head-title{font-size:15px;font-weight:750;letter-spacing:.01em}
.sd-head-sub{font-size:10px;color:var(--dsw-alias-label-tertiary);margin-top:2px;letter-spacing:.02em}
.sd-tabs{display:flex;align-items:center;gap:2px;flex:1;min-width:0;overflow:auto;scrollbar-width:none}
.sd-tabs::-webkit-scrollbar{display:none}
.sd-tab{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;padding:6px 10px;border-radius:8px;cursor:pointer;white-space:nowrap}
.sd-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sd-tab.active{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font-weight:650}
.sd-head-actions{display:flex;align-items:center;gap:8px;flex:none}
.sd-currency{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border-radius:8px;padding:5px 8px;font:inherit;font-size:10.5px;font-weight:650;cursor:pointer;white-space:nowrap}
.sd-currency:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sd-icon-btn{width:30px;height:30px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:8px;display:grid;place-items:center;cursor:pointer}
.sd-icon-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sd-console-body{flex:1;min-height:0;overflow:auto;padding:20px 22px 26px;background:var(--dsw-alias-bg-base)}
.sd-console-foot{display:flex;justify-content:space-between;align-items:center;padding:8px 18px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:10.5px;color:var(--dsw-alias-label-tertiary);flex:none}
.sd-stack{display:flex;flex-direction:column;gap:14px}
.sd-hero{display:flex;align-items:center;gap:20px;padding:18px 20px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1);background:linear-gradient(125deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-1));overflow:hidden;position:relative}
.sd-hero:after{content:"";position:absolute;right:-40px;top:-70px;width:220px;height:220px;border-radius:50%;background:color-mix(in srgb,#f26522 12%,transparent);filter:blur(2px);pointer-events:none}
.sd-hero-copy{flex:1;min-width:0;z-index:1}
.sd-brandrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sd-title{font-size:24px;line-height:1.1;margin:0;letter-spacing:-.02em;font-weight:800}
.sd-series{font-size:10px;font-weight:700;letter-spacing:.08em;color:#f26522;border:1px solid color-mix(in srgb,#f26522 45%,transparent);background:color-mix(in srgb,#f26522 9%,transparent);padding:3px 7px;border-radius:5px;white-space:nowrap}
.sd-tagline{margin:7px 0 10px;color:var(--dsw-alias-label-secondary);font-size:12.5px}
.sd-pills{display:flex;gap:6px;flex-wrap:wrap}
.sd-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:10.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);white-space:nowrap}
.sd-pill.good{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in sr,var(--dsw-alias-state-success-primary) 35%,transparent)}
.sd-pill.warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in sr,var(--dsw-alias-state-warn-primary) 35%,transparent)}
.sd-pill.bad{color:var(--dsw-alias-state-error-primary)}
.sd-hero-side{text-align:right;flex:none;z-index:1}
.sd-version{font-size:11px;color:var(--dsw-alias-label-tertiary);font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.sd-hero-quote{margin-top:8px;font-size:11px;color:var(--dsw-alias-label-tertiary);line-height:1.7}
.sd-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:10px}
.sd-kpis-three{grid-template-columns:repeat(3,minmax(0,1fr))}
.sd-num-cell{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.sd-reasons{max-height:180px;overflow:auto;font-size:11px;gap:3px}
.sd-price-table td{max-width:360px}
.sd-price-table td:nth-child(n+2){text-align:right}
.sd-segment{display:inline-flex;gap:2px;padding:3px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);border-radius:8px}
.sd-segment button{border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;padding:5px 10px;border-radius:6px;cursor:pointer}
.sd-segment button.active{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-inverted,#fff);font-weight:650}
.sd-small{font-size:10.5px;line-height:1.6}
.sd-live-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.sd-live-tool{font-size:9px;padding:4px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.sd-kpi{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2);padding:12px 13px;min-width:0}
.sd-kpi.accent{border-color:color-mix(in sr,#f26522 35%,var(--dsw-alias-border-l1));background:linear-gradient(140deg,color-mix(in sr,#f26522 7%,var(--dsw-alias-bg-layer-2)),var(--dsw-alias-bg-layer-2))}
.sd-kpi-label{font-size:10.5px;color:var(--dsw-alias-label-tertiary);letter-spacing:.02em}
.sd-kpi-value{font-size:23px;font-weight:750;margin-top:4px;line-height:1.15;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sd-kpi-sub{font-size:10.5px;color:var(--dsw-alias-label-secondary);margin-top:4px;line-height:1.45;overflow:hidden;text-overflow:ellipsis}
.sd-card{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1);padding:16px 17px;min-width:0}
.sd-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px}
.sd-card-head h2{font-size:14px;margin:0;font-weight:700;letter-spacing:.01em}
.sd-two-col{display:grid;grid-template-columns:1.4fr 1fr;gap:14px}
.sd-table-wrap{overflow:auto;border-radius:8px}
.sd-table{width:100%;border-collapse:collapse;font-size:12px}
.sd-table th{font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary);font-weight:600;text-align:left;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
.sd-table td{padding:8px;border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:top;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-table tr:last-child td{border-bottom:0}
.sd-table tr.sd-clickable{cursor:pointer}
.sd-table tr.sd-clickable:hover td{background:var(--dsw-alias-interactive-bg-hover)}
.sd-session-title{font-weight:600;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-dim{color:var(--dsw-alias-label-secondary)}
.sd-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px}
.sd-note{display:flex;align-items:flex-start;gap:8px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6;padding:0 2px}
.sd-card.sd-alert-card{border-color:color-mix(in sr,var(--dsw-alias-state-warn-primary) 32%,var(--dsw-alias-border-l1))}
.sd-empty{color:var(--dsw-alias-label-secondary);padding:22px 10px;text-align:center;line-height:1.8}
.sd-empty-card{text-align:center;padding:38px 20px}
.sd-empty-card h2{font-size:16px;margin:0 0 8px}
.sd-empty-card p{max-width:520px;margin:0 auto 16px;line-height:1.7}
.sd-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 11px;font:inherit;font-size:12px;font-weight:550;cursor:pointer;white-space:nowrap}
.sd-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sd-btn:disabled{opacity:.5;cursor:not-allowed}
.sd-btn.primary{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));border-color:transparent;color:var(--dsw-alias-label-primary-inverted,#fff)}
.sd-btn.ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary);padding:4px 7px}
.sd-btn.ghost:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover)}
.sd-btn.tiny{padding:2px 6px;font-size:10.5px}
.sd-alerts{display:flex;flex-direction:column;gap:8px}
.sd-alert{display:flex;gap:9px;align-items:flex-start;padding:9px 10px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.sd-alert-dot{width:7px;height:7px;border-radius:50%;margin-top:5px;flex:none;background:var(--dsw-alias-state-idle-primary)}
.sd-alert.warn .sd-alert-dot{background:var(--dsw-alias-state-warn-primary)}
.sd-alert.critical .sd-alert-dot{background:var(--dsw-alias-state-error-primary);box-shadow:0 0 0 3px color-mix(in sr,var(--dsw-alias-state-error-primary) 16%,transparent)}
.sd-alert-title{font-size:12px;font-weight:650}
.sd-alert-detail{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.55;margin-top:2px}
.sd-quiet{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;padding:5px 0}
.sd-banner{display:flex;align-items:flex-start;gap:7px;padding:9px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6}
.sd-banner.warn{border-color:color-mix(in sr,var(--dsw-alias-state-warn-primary) 35%,transparent);color:var(--dsw-alias-state-warn-primary);background:color-mix(in sr,var(--dsw-alias-state-warn-primary) 6%,var(--dsw-alias-bg-layer-1))}
.sd-banner.danger{border-color:color-mix(in sr,var(--dsw-alias-state-error-primary) 35%,transparent);color:var(--dsw-alias-state-error-primary);background:color-mix(in sr,var(--dsw-alias-state-error-primary) 6%,var(--dsw-alias-bg-layer-1))}
.sd-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sd-toolbar-spacer{flex:1;min-width:8px}
.sd-select,.sd-input{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 9px;font:inherit;font-size:12px;min-width:0}
.sd-select{max-width:360px}
.sd-input{flex:1}
.sd-search{display:flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:2px 6px;color:var(--dsw-alias-label-tertiary);min-width:260px}
.sd-search input{border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:5px;flex:1;min-width:100px}
.sd-project-card{background:linear-gradient(150deg,color-mix(in sr,#f26522 4%,var(--dsw-alias-bg-layer-1)),var(--dsw-alias-bg-layer-1))}
.sd-eyebrow{font-size:9.5px;letter-spacing:.1em;color:#f26522;font-weight:700;margin-bottom:3px}
.sd-summary{margin:0 0 12px;line-height:1.75;font-size:13px;color:var(--dsw-alias-label-primary)}
.sd-keypoints{display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;margin:10px 0}
.sd-keypoint{display:flex;gap:8px;align-items:flex-start;font-size:11.5px;line-height:1.55;color:var(--dsw-alias-label-secondary)}
.sd-num{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;color:#f26522;border:1px solid color-mix(in sr,#f26522 35%,transparent);border-radius:4px;padding:1px 3px;margin-top:1px;flex:none}
.sd-toc{display:flex;flex-direction:column;gap:2px}
.sd-toc-item{border:1px solid transparent;border-radius:9px}
.sd-toc-item.open{border-color:var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2)}
.sd-toc-head{display:flex;align-items:center;gap:10px;width:100%;text-align:left;border:0;background:transparent;color:inherit;padding:8px;border-radius:8px;cursor:pointer;font:inherit}
.sd-toc-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sd-chapter-index{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;color:#f26522;flex:none;width:42px}
.sd-toc-title{font-weight:600;font-size:12.5px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-toc-meta{font-size:10px;color:var(--dsw-alias-label-tertiary);flex:none;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
.sd-chapter-body{padding:4px 12px 13px 60px;font-size:12px}
.sd-chapter-summary{line-height:1.7;color:var(--dsw-alias-label-secondary)}
.sd-subhead{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);font-weight:700;margin:12px 0 5px}
.sd-points{margin:0;padding-left:17px;line-height:1.75;color:var(--dsw-alias-label-secondary)}
.sd-code-list{display:flex;flex-direction:column;gap:5px}
.sd-code-row{display:flex;flex-direction:column;gap:2px;border-left:2px solid #f26522;padding:5px 9px;background:var(--dsw-alias-markdown-code-block,var(--dsw-alias-bg-layer-2));border-radius:0 6px 6px 0}
.sd-code-row code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary)}
.sd-code-row span{font-size:10px;line-height:1.4}
.sd-quotes{display:flex;flex-direction:column;gap:7px}
.sd-quotes blockquote{margin:0;padding:8px 10px;border-left:2px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);border-radius:0 7px 7px 0;line-height:1.65;font-size:11px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap}
.sd-quotes cite{display:block;margin-top:4px;font-style:normal;font-size:9.5px;color:var(--dsw-alias-label-tertiary)}
.sd-chapter-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:11px;flex-wrap:wrap}
.sd-pre{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10.5px;line-height:1.6;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:12px;max-height:440px;overflow:auto;margin:8px 0 0}
.sd-pre.small{max-height:220px;font-size:10px}
.sd-form-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.sd-session-picker{display:grid;grid-template-columns:1fr 1fr;gap:5px;margin-top:10px;max-height:250px;overflow:auto;padding-right:4px}
.sd-pick{display:flex;align-items:center;gap:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:7px 8px;cursor:pointer;min-width:0}
.sd-pick.on{border-color:color-mix(in sr,#f26522 45%,var(--dsw-alias-border-l1));background:color-mix(in sr,#f26522 5%,var(--dsw-alias-bg-layer-2))}
.sd-pick input{accent-color:#f26522}
.sd-pick-title{font-size:11.5px;font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-groups{display:flex;flex-direction:column;gap:10px}
.sd-group-members{display:flex;flex-direction:column;gap:5px;margin-top:10px}
.sd-member{display:flex;align-items:center;gap:10px;padding:7px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.sd-member>div:first-child{flex:1;min-width:0}
.sd-member-title{font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sd-details{margin-top:10px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px}
.sd-details summary{cursor:pointer;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.sd-toc-flat{display:flex;gap:10px;padding:8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sd-bars{display:flex;align-items:flex-end;gap:3px;height:116px;padding:8px 0 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sd-bar-col{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;min-width:0}
.sd-bar-fill{width:100%;max-width:22px;background:linear-gradient(180deg,#f26522,color-mix(in sr,#f26522 50%,var(--dsw-alias-bg-layer-1)));border-radius:3px 3px 0 0;opacity:.85}
.sd-bar-col span{font-size:8px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.sd-setting-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:8px 0 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sd-setting-title{font-size:12.5px;font-weight:600;margin-bottom:3px}
.sd-switch{width:40px;height:23px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);padding:2px;cursor:pointer;flex:none}
.sd-switch span{display:block;width:17px;height:17px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transition:transform .15s ease,background .15s ease}
.sd-switch.on{background:color-mix(in sr,#f26522 22%,var(--dsw-alias-bg-layer-3));border-color:color-mix(in sr,#f26522 45%,var(--dsw-alias-border-l2))}
.sd-switch.on span{transform:translateX(17px);background:#f26522}
.sd-dl{display:grid;grid-template-columns:150px 1fr;gap:7px 12px;margin:12px 0 0;font-size:11.5px}
.sd-dl dt{color:var(--dsw-alias-label-tertiary)}
.sd-dl dd{margin:0;color:var(--dsw-alias-label-secondary);word-break:break-all}
.sd-path-row{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:8px 10px;font-size:10.5px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;overflow:auto}
.sd-about-head{display:flex;gap:16px;align-items:center;margin-bottom:12px}
.sd-about-head h2{font-size:21px;margin:0 0 2px}
.sd-about p{line-height:1.7}
.sd-about-links{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:11.5px}
.sd-about-links a{color:var(--dsw-alias-link);text-decoration:none}
.sd-donate{border-color:color-mix(in sr,#f26522 30%,var(--dsw-alias-border-l1))}
.sd-donate-grid{display:grid;grid-template-columns:180px 1fr;gap:18px;align-items:center}
.sd-qr{width:180px;height:180px;object-fit:contain;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:#fff}
.sd-donate-text{line-height:1.8;font-size:12px;margin:0 0 8px}
.sd-logo{display:block;border-radius:10px;object-fit:contain;background:#fff}
.sd-loading{padding:50px 20px;text-align:center;color:var(--dsw-alias-label-secondary)}
.sd-important{border-color:color-mix(in sr,var(--dsw-alias-state-warn-primary) 38%,var(--dsw-alias-border-l1))}
.sd-inline{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
@media (max-width:900px){.sd-kpis,.sd-kpis-three{grid-template-columns:1fr 1fr}.sd-two-col{grid-template-columns:1fr}.sd-keypoints{grid-template-columns:1fr}.sd-session-picker{grid-template-columns:1fr}.sd-hero-side{display:none}.sd-donate-grid{grid-template-columns:1fr}.sd-qr{width:150px;height:150px}.sd-dialog{height:94vh;width:98vw}.sd-console-body{padding:14px}.sd-head-brand{min-width:0}.sd-head-sub{display:none}.sd-toc-meta{display:none}}
`

    function ensureStyles() {
      if (typeof document === 'undefined') return null
      if (document.querySelector('style[data-super-dsh]')) return null
      const style = document.createElement('style')
      style.dataset.superDsh = '1'
      style.textContent = CSS
      document.head.appendChild(style)
      return () => style.remove()
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const dispose = ensureStyles()
          return () => { if (dispose) dispose() }
        }, 'super-dsh: styles')

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'super-dsh-strip', order: 90,
        }, ComposerStrip))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'super-dsh-console', order: 50,
        }, ConsoleHost))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'super-dsh-mode-dock', order: 49,
        }, ModeDock))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'super-dsh', order: 440, label: 'Super DSH',
        }, SettingsSection))
      },
    }
  },
})

