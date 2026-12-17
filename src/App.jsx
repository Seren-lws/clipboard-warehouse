import { useState, useEffect, useRef, Fragment } from "react"
import {
  fetchRecords, createRecord, updateRecord, deleteRecord,
  fetchCustomTags, addCustomTag, deleteCustomTag, renameCustomTag, seedDefaultTags,
  updateTagMeta, renameTagGroup,
  uploadImage, uploadFile, deleteStoredFiles,
  signIn, signOut, onAuthChange, getSession, getAccessToken
} from "./lib/supabase"

const DEFAULT_TAGS = [
  "ai项目", "ai聊天梗", "llm魅力时刻", "灵感备忘", "觉察",
  "生活记录", "碎碎念", "梦", "小说", "工作"
]

const TAG_COLORS = {
  "ai项目": "#7C9CB5", "ai聊天梗": "#E8A87C", "llm魅力时刻": "#D4A5C9",
  "灵感备忘": "#95B8A2", "觉察": "#B5A1D4", "生活记录": "#E8C07C",
  "碎碎念": "#C9A5A5", "梦": "#A5B8D4", "小说": "#D4C9A5", "工作": "#8FBCBB",
}

// 一组柔和、但彼此分得清的颜色，给标签挑色用（都是 6 位色值，后面会拼透明度）
const TAG_PALETTE = [
  "#7C9CB5", "#E8A87C", "#D4A5C9", "#95B8A2", "#B5A1D4", "#D9A441",
  "#C98B8B", "#6FAFAE", "#C97FA0", "#8E9F6A", "#7FA7C9", "#D98E73",
  "#A68BC2", "#B8A57A", "#7A9E8E", "#B0889E",
]

// 用户自己给标签设的颜色（从数据库读来，由 MainApp 每次渲染时同步）
let tagColorLookup = {}
function syncTagColors(tagList) {
  const map = {}
  tagList.forEach(t => { if (t.color) map[t.name] = t.color })
  tagColorLookup = map
}

// 没设颜色的标签：按名字算出一个固定颜色，同一个标签永远同一种颜色
function hashColor(name) {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return TAG_PALETTE[h % TAG_PALETTE.length]
}

const getTagColor = (tag) => tagColorLookup[tag] || TAG_COLORS[tag] || hashColor(tag)

// 新建标签时，挑一个目前用得最少的颜色，尽量不撞色
function pickNewColor(tagList) {
  const used = {}
  tagList.forEach(t => { const c = getTagColor(t.name); used[c] = (used[c] || 0) + 1 })
  let best = TAG_PALETTE[0]
  for (const c of TAG_PALETTE) if ((used[c] || 0) < (used[best] || 0)) best = c
  return best
}

// 把标签按分组排好：[{ group: "分组名" 或 null(未分组), tags: [标签名...] }]
// 分组顺序 = 分组第一次出现的顺序；未分组放最后
function groupTags(tagList) {
  const order = []
  const byGroup = {}
  tagList.forEach(t => {
    const g = t.group_name || null
    const key = g ?? "__none__"
    if (!byGroup[key]) { byGroup[key] = { group: g, tags: [] }; if (g) order.push(key) }
    byGroup[key].tags.push(t.name)
  })
  const result = order.map(k => byGroup[k])
  if (byGroup.__none__) result.push(byGroup.__none__)
  return result
}

// Mark search keyword (pink) inside a piece of plain text
function highlightQuery(text, q) {
  if (!q) return text
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")})`, "gi"))
  return parts.map((p,i) => p.toLowerCase()===q.toLowerCase()
    ? <mark key={i} style={{background:"#F5D6EE",color:"#5D4E60",borderRadius:3,padding:"0 2px"}}>{p}</mark> : p)
}

// Render **bold** and ==highlight== as React elements; optional q also marks search keyword
function renderFormatted(text, q) {
  // Split by **bold** and ==highlight== patterns
  const parts = text.split(/(\*\*[^*]+\*\*|==[^=]+==)/)
  return parts.map((part, i) => {
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i} style={{fontWeight:700}}>{highlightQuery(part.slice(2, -2), q)}</strong>
    }
    if (part.length > 4 && part.startsWith("==") && part.endsWith("==")) {
      return <mark key={i} style={{background:"#FCEABB",color:"#5D4E60",borderRadius:3,padding:"0 2px"}}>{highlightQuery(part.slice(2, -2), q)}</mark>
    }
    return <Fragment key={i}>{highlightQuery(part, q)}</Fragment>
  })
}

// Strip markdown markers for clean copy
function stripFormat(text) {
  return text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/==([^=]+)==/g, "$1")
}

function fmt(iso) {
  const d = new Date(iso)
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,"0")}/${String(d.getDate()).padStart(2,"0")}`
}
function fmtTime(iso) {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`
}
function fmtFull(iso) { return `${fmt(iso)} ${fmtTime(iso)}` }

// 月份：key 形如 "2026/11"，显示成「2026年11月」
function monthKey(iso) {
  const d = new Date(iso)
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,"0")}`
}
function monthLabel(key) {
  const [y, m] = key.split("/")
  return `${y}年${Number(m)}月`
}

// 「未分类」是一个特殊的筛选值：没打任何标签的记录
const UNTAGGED = "__untagged__"
function matchTagFilter(record, filterTag) {
  if (!filterTag) return true
  if (filterTag === UNTAGGED) return record.tags.length === 0
  return record.tags.includes(filterTag)
}
const filterTagLabel = (filterTag) => filterTag === UNTAGGED ? "未分类" : filterTag

/* ====== Icons ====== */
const I = {
  Pin: ({f}) => <svg width="16" height="16" viewBox="0 0 24 24" fill={f?"currentColor":"none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 17v5"/><path d="M9 2h6l-1 7h4l-7 8-7-8h4z"/></svg>,
  Copy: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>,
  Cal: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>,
  Tag: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>,
  Del: () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>,
  Img: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>,
  Fmt: () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/></svg>,
  Plus: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
  Search: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>,
  Export: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>,
  Left: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>,
  Right: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>,
  Close: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
  Edit: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>,
  Heart: ({f}) => <svg width="15" height="15" viewBox="0 0 24 24" fill={f?"currentColor":"none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>,
  Ai: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l2.4 7.4H22l-6 4.6 2.3 7L12 16.4 5.7 21l2.3-7L2 9.4h7.6z"/></svg>,
  File: () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>,
  Refresh: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>,
  Up: () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15"/></svg>,
  Check: () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><polyline points="8 12 11 15 16 9"/></svg>,
  Chart: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="6" y1="20" x2="6" y2="13"/><line x1="12" y1="20" x2="12" y2="5"/><line x1="18" y1="20" x2="18" y2="10"/></svg>,
  Clip: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>,
}

/* ====== Toast ====== */
function Toast({ message, visible, bottom = 40 }) {
  return <div style={{
    position:"fixed",bottom,left:"50%",transform:`translateX(-50%) translateY(${visible?0:20}px)`,
    background:"#5D4E60",color:"#FFF8F0",padding:"10px 24px",borderRadius:20,fontSize:13,
    opacity:visible?1:0,transition:"all 0.3s",pointerEvents:"none",zIndex:999,fontWeight:500,
    boxShadow:"0 4px 20px rgba(93,78,96,0.25)"
  }}>{message}</div>
}

/* ====== Format Tools ====== */
function FormatTools({ text, onFormat }) {
  const [open, setOpen] = useState(false)
  const tools = [
    { label: "去除多余空行", fn: t => t.replace(/\n{3,}/g, "\n\n") },
    { label: "去除所有空行", fn: t => t.replace(/\n\s*\n/g, "\n") },
    { label: "去除行首尾空格", fn: t => t.split("\n").map(l=>l.trim()).join("\n") },
    { label: "合并连续空格", fn: t => t.replace(/ {2,}/g, " ") },
  ]
  return (
    <div style={{ position:"relative", display:"inline-block" }}>
      <button onClick={()=>setOpen(!open)} style={{
        background:"none",border:"none",cursor:"pointer",color:"#B39DAD",
        padding:6,borderRadius:8,display:"flex",alignItems:"center",gap:4,fontSize:12
      }}><I.Fmt/> 整理</button>
      {open && <div style={{
        position:"absolute",top:"100%",left:0,background:"#FFFBF7",
        border:"1px solid #F0E6DF",borderRadius:12,padding:4,
        boxShadow:"0 8px 30px rgba(180,160,170,0.15)",zIndex:50,minWidth:160
      }}>
        {tools.map((t,i) => <button key={i} onClick={()=>{onFormat(t.fn(text));setOpen(false)}}
          style={{display:"block",width:"100%",textAlign:"left",padding:"8px 12px",background:"none",
            border:"none",cursor:"pointer",fontSize:13,color:"#5D4E60",borderRadius:8}}
          onMouseEnter={e=>e.target.style.background="#F5EDE8"}
          onMouseLeave={e=>e.target.style.background="none"}
        >{t.label}</button>)}
      </div>}
    </div>
  )
}

/* ====== Tag Picker：能搜索、按分组显示的标签选择器 ====== */
function TagPicker({ tagList, counts, isActive, onToggle, showCounts, autoFocus }) {
  const [q, setQ] = useState("")
  const query = q.trim().toLowerCase()
  const groups = groupTags(tagList)
  const hasGroups = groups.some(g => g.group)

  const shown = groups.map(g => {
    // 搜分组名也算命中：整组都显示
    const groupHit = query && g.group && g.group.toLowerCase().includes(query)
    const tags = g.tags
      .filter(t => !query || groupHit || t.toLowerCase().includes(query))
      .sort((a, b) => (counts[b] || 0) - (counts[a] || 0))
    return { ...g, tags }
  }).filter(g => g.tags.length > 0)

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",gap:6,background:"#FFF8F2",borderRadius:10,
        padding:"6px 10px",border:"1.5px solid #F0E6DF",marginBottom:10,color:"#C9B8BF"}}>
        <I.Search/>
        <input value={q} onChange={e=>setQ(e.target.value)} autoFocus={autoFocus}
          placeholder="搜标签或分组…"
          style={{flex:1,border:"none",outline:"none",background:"transparent",fontSize:12,
            color:"#5D4E60",fontFamily:"inherit",minWidth:0}}/>
        {q && <button onClick={()=>setQ("")} style={{background:"none",border:"none",cursor:"pointer",
          color:"#C9B8BF",padding:0,display:"flex"}}><I.Close/></button>}
      </div>
      {shown.length === 0 ? (
        <div style={{fontSize:12,color:"#C9B8BF",padding:"6px 2px"}}>没有叫「{q.trim()}」的标签</div>
      ) : (
        <div style={{display:"flex",flexDirection:"column",gap:10,maxHeight:300,overflowY:"auto"}}>
          {shown.map(g => (
            <div key={g.group ?? "__none__"}>
              {hasGroups && <div style={{fontSize:11,color:"#B39DAD",fontWeight:600,marginBottom:6}}>
                {g.group ?? "未分组"}
              </div>}
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                {g.tags.map(tag => {
                  const active = isActive(tag)
                  const c = getTagColor(tag)
                  return <button key={tag} onClick={()=>onToggle(tag)} style={{
                    padding:"4px 12px",borderRadius:8,fontSize:12,fontWeight:500,border:"none",cursor:"pointer",
                    transition:"all 0.2s",background:active?c:`${c}14`,color:active?"white":c,
                    display:"flex",alignItems:"center",gap:4
                  }}>
                    {tag}
                    {showCounts && counts[tag] > 0 && <span style={{fontSize:10,opacity:0.75,
                      background:active?"rgba(255,255,255,0.25)":`${c}20`,padding:"1px 5px",borderRadius:6}}>{counts[tag]}</span>}
                  </button>
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* ====== Tag Manager Modal ====== */
function TagManager({ tagList, tagCounts, metaReady, onAdd, onDelete, onRename, onUpdateMeta, onRenameGroup, onClose }) {
  const [v, setV] = useState("")
  const [newGroup, setNewGroup] = useState("")       // 新标签要放进的分组
  const [editing, setEditing] = useState(null)       // 正在重命名的标签
  const [editVal, setEditVal] = useState("")
  const [confirmDel, setConfirmDel] = useState(null) // 正在确认删除的标签
  const [colorOpen, setColorOpen] = useState(null)   // 正在挑颜色的标签
  const [groupInputFor, setGroupInputFor] = useState(null) // 正在输入「新分组名」的标签
  const [groupInputVal, setGroupInputVal] = useState("")
  const [editingGroup, setEditingGroup] = useState(null)   // 正在改名的分组
  const [groupNameVal, setGroupNameVal] = useState("")

  const groups = groupTags(tagList)
  const groupNames = groups.filter(g => g.group).map(g => g.group)
  const metaOf = (name) => tagList.find(t => t.name === name) || {}

  const startRename = (tag) => { setEditing(tag); setEditVal(tag) }
  const confirmRename = () => {
    if (editVal.trim() && editVal.trim() !== editing) {
      onRename(editing, editVal.trim())
    }
    setEditing(null); setEditVal("")
  }
  const doAdd = () => {
    if (!v.trim()) return
    onAdd(v.trim(), newGroup || null)
    setV("")
  }
  const confirmGroupRename = () => {
    const nv = groupNameVal.trim()
    if (nv && nv !== editingGroup) onRenameGroup(editingGroup, nv)
    setEditingGroup(null); setGroupNameVal("")
  }
  const confirmNewGroup = (tag) => {
    const g = groupInputVal.trim()
    if (g) onUpdateMeta(tag, { group_name: g })
    setGroupInputFor(null); setGroupInputVal("")
  }

  const smallBtn = {background:"none",border:"none",cursor:"pointer",padding:0,display:"flex",flexShrink:0}
  const selectStyle = {fontSize:11,color:"#8A7A6D",background:"white",border:"1px solid #EDE4DD",
    borderRadius:6,padding:"2px 4px",outline:"none",fontFamily:"inherit",maxWidth:92,flexShrink:0,cursor:"pointer"}

  return (
    <div style={{position:"fixed",inset:0,background:"rgba(93,78,96,0.3)",zIndex:100,
      display:"flex",alignItems:"center",justifyContent:"center",backdropFilter:"blur(4px)"
    }} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:"#FFFBF7",borderRadius:20,padding:24,width:"min(420px, 94vw)",
        boxShadow:"0 20px 60px rgba(93,78,96,0.2)",maxHeight:"88vh",display:"flex",flexDirection:"column"
      }}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
          <h3 style={{margin:0,fontSize:16,color:"#5D4E60",fontWeight:600}}>管理标签</h3>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD"}}><I.Close/></button>
        </div>

        {!metaReady && <div style={{fontSize:11,color:"#A89585",background:"#FAF3E8",borderRadius:10,
          padding:"8px 12px",marginBottom:12,lineHeight:1.6,borderLeft:"3px solid #E8C07C"}}>
          颜色和分组还不能保存：需要先在 Supabase 运行一小段 SQL（给标签表加两个字段）。现在看到的颜色是自动分配的。
        </div>}

        {/* 添加新标签 */}
        <div style={{display:"flex",gap:6,marginBottom:12}}>
          <input value={v} onChange={e=>setV(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter")doAdd()}}
            placeholder="添加新标签…"
            style={{flex:1,minWidth:0,padding:"8px 12px",borderRadius:10,border:"1.5px solid #EDE4DD",
              fontSize:13,outline:"none",background:"#FFF8F2",color:"#5D4E60",fontFamily:"inherit"}}
          />
          {metaReady && groupNames.length > 0 && <select value={newGroup} onChange={e=>setNewGroup(e.target.value)}
            style={{...selectStyle,fontSize:12,padding:"0 4px",maxWidth:90}}>
            <option value="">不分组</option>
            {groupNames.map(g => <option key={g} value={g}>{g}</option>)}
          </select>}
          <button onClick={doAdd}
            style={{background:"#D4A5C9",color:"white",border:"none",borderRadius:10,
              padding:"8px 14px",cursor:"pointer",fontSize:13,fontWeight:500,flexShrink:0}}>添加</button>
        </div>
        <div style={{fontSize:11,color:"#C9B8BF",marginBottom:10,lineHeight:1.6}}>
          点色块换颜色 · 点名字重命名{metaReady ? " · 右边下拉框换分组 · 点分组名可改名" : ""}
        </div>

        {/* 按分组列出所有标签 */}
        <div style={{display:"flex",flexDirection:"column",gap:14,overflowY:"auto",flex:1,minHeight:0,paddingRight:2}}>
          {groups.map(g => (
            <div key={g.group ?? "__none__"}>
              {(groupNames.length > 0) && <div style={{marginBottom:6}}>
                {editingGroup && editingGroup === g.group ? (
                  <input value={groupNameVal} onChange={e=>setGroupNameVal(e.target.value)} autoFocus
                    onKeyDown={e=>{if(e.key==="Enter")confirmGroupRename();if(e.key==="Escape")setEditingGroup(null)}}
                    onBlur={confirmGroupRename}
                    style={{fontSize:12,fontWeight:600,padding:"2px 8px",borderRadius:6,border:"1.5px solid #D4A5C9",
                      outline:"none",color:"#5D4E60",background:"white",fontFamily:"inherit"}}/>
                ) : (
                  <span onClick={()=>{ if (g.group && metaReady) { setEditingGroup(g.group); setGroupNameVal(g.group) } }}
                    style={{fontSize:12,fontWeight:600,color:"#B39DAD",cursor:g.group&&metaReady?"pointer":"default"}}>
                    {g.group ?? "未分组"} <span style={{fontWeight:400,color:"#D4C6CC"}}>· {g.tags.length}</span>
                  </span>
                )}
              </div>}
              <div style={{display:"flex",flexDirection:"column",gap:6}}>
                {g.tags.map(tag => {
                  const c = getTagColor(tag)
                  const meta = metaOf(tag)
                  return (
                    <div key={tag} style={{background:`${c}10`,borderRadius:10,padding:"8px 10px"}}>
                      <div style={{display:"flex",alignItems:"center",gap:8,fontSize:13}}>
                        {/* 色块：点开挑颜色 */}
                        <button onClick={()=>metaReady && setColorOpen(colorOpen===tag?null:tag)} title={metaReady?"换颜色":"运行 SQL 后才能换颜色"}
                          style={{...smallBtn,width:16,height:16,borderRadius:8,background:c,
                            cursor:metaReady?"pointer":"default",boxShadow:colorOpen===tag?`0 0 0 2px white, 0 0 0 4px ${c}`:"none"}}/>
                        {editing === tag ? (
                          <input value={editVal} onChange={e=>setEditVal(e.target.value)} autoFocus
                            onKeyDown={e=>{if(e.key==="Enter")confirmRename();if(e.key==="Escape"){setEditing(null)}}}
                            onBlur={confirmRename}
                            style={{flex:1,minWidth:0,padding:"2px 8px",borderRadius:6,border:"1.5px solid #D4A5C9",
                              fontSize:13,outline:"none",background:"white",color:"#5D4E60",fontFamily:"inherit"}}/>
                        ) : (
                          <span onClick={()=>startRename(tag)} style={{flex:1,minWidth:0,color:c,cursor:"pointer",
                            fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                            {tag}
                            {tagCounts[tag] > 0 && <span style={{fontSize:10,color:"#C9B8BF",fontWeight:400,marginLeft:4}}>{tagCounts[tag]}</span>}
                          </span>
                        )}
                        {/* 换分组 */}
                        {metaReady && confirmDel !== tag && (groupInputFor === tag ? (
                          <input value={groupInputVal} onChange={e=>setGroupInputVal(e.target.value)} autoFocus
                            placeholder="新分组名"
                            onKeyDown={e=>{if(e.key==="Enter")confirmNewGroup(tag);if(e.key==="Escape")setGroupInputFor(null)}}
                            onBlur={()=>confirmNewGroup(tag)}
                            style={{...selectStyle,width:80,cursor:"text"}}/>
                        ) : (
                          <select value={meta.group_name || ""} onChange={e=>{
                              const val = e.target.value
                              if (val === "__new__") { setGroupInputFor(tag); setGroupInputVal("") }
                              else onUpdateMeta(tag, { group_name: val || null })
                            }} style={selectStyle}>
                            <option value="">不分组</option>
                            {groupNames.map(gn => <option key={gn} value={gn}>{gn}</option>)}
                            <option value="__new__">＋ 新分组…</option>
                          </select>
                        ))}
                        {confirmDel === tag ? (
                          <span style={{display:"flex",alignItems:"center",gap:4,flexShrink:0,fontSize:11}}>
                            <span style={{color:"#A89585"}}>
                              {tagCounts[tag] ? `${tagCounts[tag]}条记录会摘掉它` : "确定删除？"}
                            </span>
                            <button onClick={()=>{onDelete(tag);setConfirmDel(null)}} style={{
                              background:"#C27070",color:"white",border:"none",borderRadius:6,
                              padding:"2px 8px",cursor:"pointer",fontSize:11,fontWeight:600
                            }}>删除</button>
                            <button onClick={()=>setConfirmDel(null)} style={{
                              background:"#F0EAE4",color:"#8A7A6D",border:"none",borderRadius:6,
                              padding:"2px 8px",cursor:"pointer",fontSize:11,fontWeight:500
                            }}>取消</button>
                          </span>
                        ) : (
                          <button onClick={()=>setConfirmDel(tag)} title="删除标签" style={{...smallBtn,
                            color:"#D4B8B8",padding:2,fontSize:16}}>×</button>
                        )}
                      </div>
                      {/* 调色板 */}
                      {colorOpen === tag && <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:10,paddingLeft:24}}>
                        {TAG_PALETTE.map(pc => <button key={pc} onClick={()=>{onUpdateMeta(tag,{color:pc});setColorOpen(null)}}
                          style={{...smallBtn,width:22,height:22,borderRadius:11,background:pc,
                            boxShadow:pc===c?`0 0 0 2px white, 0 0 0 4px ${pc}`:"none"}}/>)}
                      </div>}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ====== Export Modal ====== */
function ExportModal({ records, filterTag, calendarDate, onClose }) {
  const getFiltered = () => records.filter(r => {
    if (!matchTagFilter(r, filterTag)) return false
    if (calendarDate && fmt(r.created_at) !== calendarDate) return false
    return true
  })

  const buildTxt = (recs) => recs.map(r => {
    const tags = r.tags.length > 0 ? ` [${r.tags.join(", ")}]` : ""
    const pin = r.pinned ? " 📌" : ""
    const notes = r.notes ? `\n备注：${r.notes}` : ""
    return `--- ${fmtFull(r.created_at)}${pin}${tags} ---\n${r.content}${notes}`
  }).join("\n\n")

  const buildJson = (recs) => JSON.stringify(recs.map(r => ({
    content: r.content, tags: r.tags, pinned: r.pinned, notes: r.notes || "",
    created_at: r.created_at, images: r.images
  })), null, 2)

  const doExport = (scope, format) => {
    const recs = scope === "all" ? records : getFiltered()
    if (recs.length === 0) return
    const content = format === "txt" ? buildTxt(recs) : buildJson(recs)
    const mime = format === "txt" ? "text/plain" : "application/json"
    let label = "全部"
    if (scope === "filtered") {
      if (filterTag) label = `标签_${filterTagLabel(filterTag)}`
      else if (calendarDate) label = `日期_${calendarDate.replace(/\//g, "-")}`
    }
    const blob = new Blob([content], { type: `${mime};charset=utf-8` })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = `剪贴板仓库_${label}_${fmt(new Date().toISOString()).replace(/\//g, "-")}.${format}`
    a.click()
    URL.revokeObjectURL(a.href)
    onClose()
  }

  const filtered = getFiltered()
  const hasFilter = filterTag || calendarDate
  const filterLabel = filterTag ? `标签「${filterTagLabel(filterTag)}」` : calendarDate || ""

  const btnStyle = (active) => ({
    flex:1,padding:"10px 0",borderRadius:12,border: active ? "1.5px solid #D4A5C9" : "1.5px solid #E8DFD8",
    background: active ? "linear-gradient(135deg, #D4A5C920, #C9A5D420)" : "white",
    cursor: active ? "pointer" : "default",fontSize:13,
    color: active ? "#5D4E60" : "#C9B8BF",fontWeight:500
  })

  return (
    <div style={{position:"fixed",inset:0,background:"rgba(93,78,96,0.3)",zIndex:100,
      display:"flex",alignItems:"center",justifyContent:"center",backdropFilter:"blur(4px)"
    }} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:"#FFFBF7",borderRadius:20,padding:28,width:320,
        boxShadow:"0 20px 60px rgba(93,78,96,0.2)"
      }}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
          <h3 style={{margin:0,fontSize:16,color:"#5D4E60",fontWeight:600}}>导出记录</h3>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD"}}><I.Close/></button>
        </div>
        <div style={{marginBottom: hasFilter ? 16 : 0}}>
          <div style={{fontSize:12,color:"#B39DAD",fontWeight:600,marginBottom:10}}>全部导出（{records.length}条）</div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={()=>doExport("all","txt")} style={btnStyle(true)}>📄 TXT</button>
            <button onClick={()=>doExport("all","json")} style={btnStyle(true)}>📦 JSON</button>
          </div>
        </div>
        {hasFilter && <div style={{borderTop:"1px solid #F0EAE4",paddingTop:16}}>
          <div style={{fontSize:12,color:"#B39DAD",fontWeight:600,marginBottom:10}}>
            按当前筛选导出：{filterLabel}（{filtered.length}条）
          </div>
          <div style={{display:"flex",gap:8}}>
            <button onClick={()=>filtered.length>0&&doExport("filtered","txt")} style={btnStyle(filtered.length>0)}>📄 TXT</button>
            <button onClick={()=>filtered.length>0&&doExport("filtered","json")} style={btnStyle(filtered.length>0)}>📦 JSON</button>
          </div>
        </div>}
      </div>
    </div>
  )
}

/* ====== Calendar ====== */
function CalendarView({ records, onSelectDate, selectedDate }) {
  const [vd, setVd] = useState(new Date())
  const y = vd.getFullYear(), m = vd.getMonth()
  const dim = new Date(y, m+1, 0).getDate()
  const fd = new Date(y, m, 1).getDay()
  const wk = ["日","一","二","三","四","五","六"]

  const counts = {}
  records.forEach(r => { const k = fmt(r.created_at); counts[k] = (counts[k]||0)+1 })

  const days = []
  for (let i=0; i<fd; i++) days.push(null)
  for (let d=1; d<=dim; d++) days.push(d)

  return (
    <div style={{padding:"0 4px"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
        <button onClick={()=>setVd(new Date(y,m-1,1))} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD",padding:4}}><I.Left/></button>
        <span style={{fontSize:15,fontWeight:600,color:"#5D4E60"}}>{y}年{m+1}月</span>
        <button onClick={()=>setVd(new Date(y,m+1,1))} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD",padding:4}}><I.Right/></button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4,textAlign:"center"}}>
        {wk.map(w => <div key={w} style={{fontSize:11,color:"#B39DAD",padding:"4px 0",fontWeight:500}}>{w}</div>)}
        {days.map((d,i) => {
          if (d===null) return <div key={`e${i}`}/>
          const dk = `${y}/${String(m+1).padStart(2,"0")}/${String(d).padStart(2,"0")}`
          const c = counts[dk]||0
          const sel = selectedDate===dk
          const today = dk === fmt(new Date().toISOString())
          return <button key={d} onClick={()=>c>0&&onSelectDate(dk)} style={{
            background: sel ? "#D4A5C9" : c>0 ? `rgba(212,165,201,${Math.min(0.15+c*0.08,0.45)})` : "transparent",
            border: today ? "2px solid #D4A5C9" : "2px solid transparent",
            borderRadius:10,padding:"8px 2px",cursor:c>0?"pointer":"default",
            color:sel?"white":"#5D4E60",fontSize:13,fontWeight:today?700:400,
            transition:"all 0.2s",minHeight:44,display:"flex",flexDirection:"column",
            alignItems:"center",justifyContent:"center",gap:2
          }}>
            <span>{d}</span>
            {c>0 && <span style={{fontSize:9,color:sel?"rgba(255,255,255,0.85)":"#D4A5C9",fontWeight:600}}>{c}条</span>}
          </button>
        })}
      </div>
    </div>
  )
}

/* ====== Record Card ====== */
function RecordCard({ record, onPin, onFavorite, onDelete, onCopy, onEdit, onPreview, sq, selectMode, selected, onSelect }) {
  const [exp, setExp] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const isLong = record.content.length > 150
  // 搜索时自动展开全文，免得命中的字被截在「…」后面
  const showFull = exp || !!sq
  const txt = isLong && !showFull ? record.content.slice(0,150)+"…" : record.content

  return (
    <div onClick={selectMode ? ()=>onSelect(record.id) : undefined} style={{
      background:selected?"#FDF6FB":record.pinned?"#FFFBF7":"#FFFFFF",borderRadius:16,padding:"16px 18px",
      border:selected?"1.5px solid #D4A5C9":record.pinned?"1.5px solid #E8D5C4":"1px solid #F0EAE4",
      boxShadow:record.pinned?"0 4px 20px rgba(212,165,201,0.1)":"0 2px 8px rgba(180,160,170,0.06)",
      transition:"all 0.25s",position:"relative",cursor:selectMode?"pointer":"auto",userSelect:selectMode?"none":"auto"
    }}>
      {record.pinned && <div style={{
        position:"absolute",top:-1,right:16,background:"#D4A5C9",color:"white",
        fontSize:9,padding:"2px 8px 4px",borderRadius:"0 0 6px 6px",fontWeight:600,letterSpacing:1
      }}>置顶</div>}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
        <span style={{fontSize:11,color:"#B5A1A8",fontWeight:500,display:"flex",alignItems:"center",gap:8}}>
          {selectMode && <span style={{width:18,height:18,borderRadius:9,flexShrink:0,display:"flex",
            alignItems:"center",justifyContent:"center",fontSize:11,color:"white",
            background:selected?"#D4A5C9":"white",border:selected?"1.5px solid #D4A5C9":"1.5px solid #DDD0D6"}}>{selected?"✓":""}</span>}
          {fmtFull(record.created_at)}
        </span>
        {!selectMode && <div style={{display:"flex",gap:2}}>
          {[
            { icon: <I.Copy/>, fn: ()=>onCopy(record.content), c: "#C9B8BF", t: "复制" },
            { icon: <I.Heart f={record.favorited}/>, fn: ()=>onFavorite(record.id, !record.favorited), c: record.favorited?"#E88CA5":"#C9B8BF", t: record.favorited?"取消收藏":"收藏" },
            { icon: <I.Edit/>, fn: ()=>onEdit(record), c: "#C9B8BF", t: "编辑" },
            { icon: <I.Pin f={record.pinned}/>, fn: ()=>onPin(record.id, !record.pinned), c: record.pinned?"#D4A5C9":"#C9B8BF", t: record.pinned?"取消置顶":"置顶" },
          ].map((b,i) => <button key={i} onClick={b.fn} title={b.t} style={{
            background:"none",border:"none",cursor:"pointer",color:b.c,padding:4,borderRadius:6,display:"flex"
          }}>{b.icon}</button>)}
          {confirmDel ? (
            <span style={{display:"flex",alignItems:"center",gap:2,fontSize:11,marginLeft:2}}>
              <button onClick={()=>{onDelete(record.id);setConfirmDel(false)}} style={{
                background:"#C27070",color:"white",border:"none",borderRadius:6,
                padding:"2px 8px",cursor:"pointer",fontSize:11,fontWeight:600
              }}>确认</button>
              <button onClick={()=>setConfirmDel(false)} style={{
                background:"#F0EAE4",color:"#8A7A6D",border:"none",borderRadius:6,
                padding:"2px 8px",cursor:"pointer",fontSize:11,fontWeight:500
              }}>取消</button>
            </span>
          ) : (
            <button onClick={()=>setConfirmDel(true)} title="删除" style={{
              background:"none",border:"none",cursor:"pointer",color:"#C27070",padding:4,borderRadius:6,display:"flex"
            }}><I.Del/></button>
          )}
        </div>}
      </div>
      <div style={{fontSize:14,lineHeight:1.75,color:"#4A3F4A",whiteSpace:"pre-wrap",wordBreak:"break-word",
        marginBottom: (record.tags.length>0||(record.images||[]).length>0)?10:0}}>
        {renderFormatted(txt, sq)}
        {isLong && !sq && <button onClick={e=>{e.stopPropagation();setExp(!exp)}} style={{
          background:"none",border:"none",color:"#D4A5C9",cursor:"pointer",fontSize:12,padding:"0 4px",fontWeight:500
        }}>{exp?"收起":"展开"}</button>}
      </div>
      {record.images && record.images.length > 0 && (
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
          {record.images.map((img,i) => <img key={i} src={img} onClick={selectMode ? undefined : ()=>onPreview(img)} style={{
            width:80,height:80,objectFit:"cover",borderRadius:10,border:"1px solid #F0E6DF",cursor:"pointer"
          }}/>)}
        </div>
      )}
      {record.files && record.files.length > 0 && (
        <div style={{display:"flex",flexDirection:"column",gap:4,marginBottom:10}}>
          {record.files.map((f,i) => <a key={i} href={f.url} target="_blank" rel="noopener noreferrer"
            style={{display:"flex",alignItems:"center",gap:8,padding:"7px 12px",
              background:"#F5EDE8",borderRadius:8,fontSize:12,color:"#5D4E60",
              textDecoration:"none",transition:"background 0.15s",pointerEvents:selectMode?"none":"auto"}}
            onMouseEnter={e=>e.currentTarget.style.background="#EDE4DD"}
            onMouseLeave={e=>e.currentTarget.style.background="#F5EDE8"}>
            <I.File/>
            <span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{f.name}</span>
            <span style={{fontSize:10,color:"#B39DAD",flexShrink:0}}>
              {f.size < 1024*1024 ? Math.round(f.size/1024)+"KB" : (f.size/1024/1024).toFixed(1)+"MB"}
            </span>
          </a>)}
        </div>
      )}
      {record.notes && <div style={{fontSize:12,color:"#A89585",marginBottom:8,
        padding:"6px 10px",background:"#FAF6F0",borderRadius:8,borderLeft:"3px solid #E8C07C",
        lineHeight:1.5}}>✎ {record.notes}</div>}
      {record.tags.length > 0 && (
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {record.tags.map(tag => <span key={tag} style={{
            fontSize:11,padding:"3px 10px",borderRadius:8,
            background:`${getTagColor(tag)}15`,color:getTagColor(tag),fontWeight:500
          }}>{tag}</span>)}
        </div>
      )}
    </div>
  )
}

/* ====== AI Chat Modal ====== */
function AiChat({ records, allTags, onClose }) {
  const [aiTag, setAiTag] = useState(null)
  const [selected, setSelected] = useState(new Set())
  const [question, setQuestion] = useState("")
  const [reply, setReply] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const replyRef = useRef(null)

  const filtered = aiTag ? records.filter(r => r.tags.includes(aiTag)) : records
  const toggleSelect = (id) => setSelected(prev => {
    const next = new Set(prev)
    next.has(id) ? next.delete(id) : next.add(id)
    return next
  })
  const selectAll = () => setSelected(new Set(filtered.map(r => r.id)))
  const selectNone = () => setSelected(new Set())

  const handleSend = async () => {
    if (!question.trim() || selected.size === 0) return
    setLoading(true); setError(""); setReply("")
    const context = records
      .filter(r => selected.has(r.id))
      .map(r => {
        const meta = [`时间：${fmtFull(r.created_at)}`]
        if (r.tags.length) meta.push(`标签：${r.tags.join("、")}`)
        if (r.notes) meta.push(`备注：${r.notes}`)
        return `[${meta.join(" | ")}]\n${stripFormat(r.content)}`
      }).join("\n\n---\n\n")

    try {
      const token = await getAccessToken()
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
        body: JSON.stringify({
          messages: [
            { role: "system", content: "你是一个私人笔记助手。用户会给你一些笔记内容作为参考，请根据这些内容回答用户的问题。回答要简洁、有洞察力、温柔。如果笔记内容不足以回答问题，请如实说明。" },
            { role: "user", content: `以下是我选择的笔记内容：\n\n${context}\n\n---\n\n我的问题：${question}` }
          ]
        })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "请求失败")
      setReply(data.reply)
      setTimeout(() => replyRef.current?.scrollIntoView({ behavior: "smooth" }), 100)
    } catch (e) {
      setError(e.message || "请求失败，请检查 API 配置")
    }
    setLoading(false)
  }

  return (
    <div style={{position:"fixed",inset:0,background:"rgba(93,78,96,0.4)",zIndex:100,
      display:"flex",alignItems:"flex-end",justifyContent:"center",backdropFilter:"blur(4px)"
    }} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{
        background:"#FFFBF7",borderRadius:"20px 20px 0 0",width:"100%",maxWidth:520,
        maxHeight:"90vh",display:"flex",flexDirection:"column",
        boxShadow:"0 -10px 40px rgba(93,78,96,0.15)"
      }}>
        {/* Header */}
        <div style={{padding:"18px 20px 12px",borderBottom:"1px solid #F0EAE4",
          display:"flex",justifyContent:"space-between",alignItems:"center",flexShrink:0}}>
          <h3 style={{margin:0,fontSize:16,color:"#5D4E60",fontWeight:600,display:"flex",alignItems:"center",gap:6}}>
            <I.Ai/> AI 洞察
          </h3>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD"}}><I.Close/></button>
        </div>

        {/* Scrollable content */}
        <div style={{flex:1,overflowY:"auto",padding:"12px 20px"}}>
          {/* Tag filter */}
          <div style={{marginBottom:12}}>
            <div style={{fontSize:11,color:"#B39DAD",fontWeight:600,marginBottom:8}}>选择标签</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
              <button onClick={()=>{setAiTag(null);setSelected(new Set())}} style={{
                padding:"4px 12px",borderRadius:8,fontSize:12,fontWeight:500,border:"none",cursor:"pointer",
                background:aiTag===null?"#5D4E60":"#F0EAE4",color:aiTag===null?"white":"#8A7A6D"
              }}>全部</button>
              {allTags.filter(t => records.some(r => r.tags.includes(t))).map(tag => (
                <button key={tag} onClick={()=>{setAiTag(tag);setSelected(new Set())}} style={{
                  padding:"4px 12px",borderRadius:8,fontSize:12,fontWeight:500,border:"none",cursor:"pointer",
                  background:aiTag===tag?getTagColor(tag):`${getTagColor(tag)}15`,
                  color:aiTag===tag?"white":getTagColor(tag)
                }}>{tag}</button>
              ))}
            </div>
          </div>

          {/* Record selection */}
          <div style={{marginBottom:12}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <span style={{fontSize:11,color:"#B39DAD",fontWeight:600}}>
                选择内容（{selected.size}/{filtered.length}）
              </span>
              <div style={{display:"flex",gap:8}}>
                <button onClick={selectAll} style={{fontSize:11,color:"#D4A5C9",background:"none",border:"none",cursor:"pointer",fontWeight:500}}>全选</button>
                <button onClick={selectNone} style={{fontSize:11,color:"#B39DAD",background:"none",border:"none",cursor:"pointer",fontWeight:500}}>取消</button>
              </div>
            </div>
            <div style={{maxHeight:200,overflowY:"auto",display:"flex",flexDirection:"column",gap:6}}>
              {filtered.length === 0 ? (
                <div style={{textAlign:"center",padding:20,color:"#C9B8BF",fontSize:12}}>该标签下没有记录</div>
              ) : filtered.map(r => (
                <label key={r.id} style={{
                  display:"flex",gap:10,padding:"8px 12px",borderRadius:10,cursor:"pointer",
                  background:selected.has(r.id)?"#F5EDE8":"white",
                  border:selected.has(r.id)?"1.5px solid #D4A5C9":"1px solid #F0EAE4",
                  transition:"all 0.15s",alignItems:"flex-start"
                }}>
                  <input type="checkbox" checked={selected.has(r.id)} onChange={()=>toggleSelect(r.id)}
                    style={{marginTop:2,accentColor:"#D4A5C9"}}/>
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:12,color:"#4A3F4A",lineHeight:1.5,
                      overflow:"hidden",textOverflow:"ellipsis",display:"-webkit-box",
                      WebkitLineClamp:2,WebkitBoxOrient:"vertical"
                    }}>{stripFormat(r.content)}</div>
                    <div style={{fontSize:10,color:"#B5A1A8",marginTop:2}}>{fmtFull(r.created_at)}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* AI Reply */}
          {reply && <div ref={replyRef} style={{marginBottom:12,padding:"14px 16px",borderRadius:12,
            background:"linear-gradient(135deg, #F5EDE8, #FDF6FF)",border:"1px solid #E8DFD8",
            fontSize:13,lineHeight:1.8,color:"#4A3F4A",whiteSpace:"pre-wrap"}}>
            <div style={{fontSize:10,color:"#D4A5C9",fontWeight:600,marginBottom:8}}>✦ AI 回复</div>
            {reply}
          </div>}
          {error && <div style={{marginBottom:12,padding:"10px 14px",borderRadius:10,
            background:"#FFF0F0",border:"1px solid #F5D5D5",fontSize:12,color:"#C97070"}}>{error}</div>}
        </div>

        {/* Input area - fixed at bottom */}
        <div style={{padding:"12px 20px 20px",borderTop:"1px solid #F0EAE4",flexShrink:0,
          background:"#FFFBF7"}}>
          <div style={{display:"flex",gap:8}}>
            <input value={question} onChange={e=>setQuestion(e.target.value)}
              onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!loading){e.preventDefault();handleSend()}}}
              placeholder={selected.size===0?"请先选择内容…":"问点什么吧…"}
              disabled={selected.size===0||loading}
              style={{flex:1,padding:"10px 14px",borderRadius:12,border:"1.5px solid #EDE4DD",
                fontSize:13,outline:"none",background:selected.size===0?"#F5F0EB":"white",
                color:"#5D4E60",fontFamily:"inherit"}}/>
            <button onClick={handleSend}
              disabled={!question.trim()||selected.size===0||loading}
              style={{
                padding:"10px 18px",borderRadius:12,border:"none",fontSize:13,fontWeight:600,
                background:question.trim()&&selected.size>0&&!loading
                  ?"linear-gradient(135deg, #B5A1D4, #D4A5C9)":"#E8DFD8",
                color:"white",cursor:question.trim()&&selected.size>0&&!loading?"pointer":"default",
                transition:"all 0.2s",minWidth:56
              }}>{loading ? "…" : "发送"}</button>
          </div>
          {selected.size > 0 && <div style={{fontSize:10,color:"#C9B8BF",marginTop:6,paddingLeft:4}}>
            已选 {selected.size} 条记录作为上下文
          </div>}
        </div>
      </div>
    </div>
  )
}

/* ====== 批量打标签：底部弹出的面板 ====== */
function BatchTagSheet({ tagList, tagCounts, count, saving, onApply, onClose }) {
  const [picked, setPicked] = useState([])
  const toggle = (t) => setPicked(p => p.includes(t) ? p.filter(x => x !== t) : [...p, t])
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(93,78,96,0.35)",zIndex:100,
      display:"flex",alignItems:"flex-end",justifyContent:"center",backdropFilter:"blur(4px)"}} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{background:"#FFFBF7",borderRadius:"20px 20px 0 0",
        width:"100%",maxWidth:520,padding:"18px 20px 22px",boxShadow:"0 -10px 40px rgba(93,78,96,0.15)",
        maxHeight:"85vh",display:"flex",flexDirection:"column"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
          <h3 style={{margin:0,fontSize:16,color:"#5D4E60",fontWeight:600}}>给 {count} 条记录打标签</h3>
          <button onClick={onClose} style={{background:"none",border:"none",cursor:"pointer",color:"#B39DAD"}}><I.Close/></button>
        </div>
        <div style={{fontSize:11,color:"#C9B8BF",marginBottom:12}}>选中的标签会加到每一条上，原来的标签保留不动</div>
        <div style={{flex:1,minHeight:0,overflowY:"auto"}}>
          <TagPicker tagList={tagList} counts={tagCounts} isActive={t => picked.includes(t)} onToggle={toggle}/>
        </div>
        <button onClick={()=>onApply(picked)} disabled={!picked.length || saving} style={{
          marginTop:14,width:"100%",padding:"12px",borderRadius:12,border:"none",fontSize:14,fontWeight:600,
          color:"white",cursor:picked.length&&!saving?"pointer":"default",
          background:picked.length&&!saving?"linear-gradient(135deg, #D4A5C9 0%, #C9A5D4 100%)":"#E8DFD8"
        }}>{saving ? "保存中…" : picked.length ? `加上 ${picked.join("、")}` : "先选标签"}</button>
      </div>
    </div>
  )
}

/* ====== 回顾页 ====== */
function dayKeyToDate(k) { const [y, m, d] = k.split("/").map(Number); return new Date(y, m - 1, d) }

function ReviewView({ records, tagList, tagCounts, untaggedCount, onJumpMonth, onJumpTag, onOrganize }) {
  const [hoverMonth, setHoverMonth] = useState(null)
  const [showAllTags, setShowAllTags] = useState(false)

  if (records.length === 0) {
    return <div style={{textAlign:"center",padding:"48px 20px",color:"#C9B8BF",fontSize:13}}>还没有记录，写点什么吧 ✿</div>
  }

  // ---- 总览数字 ----
  const days = [...new Set(records.map(r => fmt(r.created_at)))].sort()
  let longest = 1, run = 1
  for (let i = 1; i < days.length; i++) {
    const gap = Math.round((dayKeyToDate(days[i]) - dayKeyToDate(days[i - 1])) / 864e5)
    run = gap === 1 ? run + 1 : 1
    if (run > longest) longest = run
  }
  const firstDay = days[0]
  const sinceDays = Math.round((dayKeyToDate(fmt(new Date().toISOString())) - dayKeyToDate(firstDay)) / 864e5) + 1

  // ---- 每月条数（从第一条记录的月份到本月，最多显示最近 12 个月）----
  const monthCount = {}
  records.forEach(r => { const k = monthKey(r.created_at); monthCount[k] = (monthCount[k] || 0) + 1 })
  const months = []
  const now = new Date()
  const [fy, fm] = firstDay.split("/").map(Number)
  for (let d = new Date(fy, fm - 1, 1); d <= now; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const k = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}`
    months.push({ key: k, count: monthCount[k] || 0 })
  }
  const shownMonths = months.slice(-12)
  const maxMonth = Math.max(...shownMonths.map(m => m.count), 1)
  const peak = shownMonths.reduce((a, b) => b.count > a.count ? b : a, shownMonths[0])
  const thisMonth = shownMonths[shownMonths.length - 1]
  const lastMonth = shownMonths[shownMonths.length - 2]
  const focusMonth = shownMonths.find(m => m.key === hoverMonth) || thisMonth

  // 某个月里最常用的标签
  const topTagsIn = (k, n) => {
    const c = {}
    records.filter(r => monthKey(r.created_at) === k).forEach(r => r.tags.forEach(t => { c[t] = (c[t] || 0) + 1 }))
    return Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, n)
  }
  const focusTop = topTagsIn(focusMonth.key, 3)

  // ---- 标签排行 ----
  const ranked = Object.keys(tagCounts).filter(t => tagCounts[t] > 0).sort((a, b) => tagCounts[b] - tagCounts[a])
  const shownTags = showAllTags ? ranked : ranked.slice(0, 8)
  const maxTag = Math.max(...ranked.map(t => tagCounts[t]), 1)

  // ---- 分组占比（一条记录只要带了这个组里的任一标签就算一次）----
  const groupOf = {}
  tagList.forEach(t => { if (t.group_name) groupOf[t.name] = t.group_name })
  const groupCount = {}
  records.forEach(r => {
    const gs = new Set(r.tags.map(t => groupOf[t]).filter(Boolean))
    gs.forEach(g => { groupCount[g] = (groupCount[g] || 0) + 1 })
  })
  const groupsRanked = Object.keys(groupCount).sort((a, b) => groupCount[b] - groupCount[a])
  const maxGroup = Math.max(...groupsRanked.map(g => groupCount[g]), 1)

  const card = {background:"#FFFFFF",borderRadius:16,padding:16,border:"1px solid #F0EAE4"}
  const cardTitle = {fontSize:13,fontWeight:700,color:"#5D4E60",marginBottom:12}
  const muted = {fontSize:11,color:"#B39DAD"}
  const tile = (value, unit, label) => (
    <div style={{...card,flex:1,padding:"14px 10px",textAlign:"center"}}>
      <div style={{fontSize:22,fontWeight:700,color:"#5D4E60",lineHeight:1.2}}>
        {value}<span style={{fontSize:12,fontWeight:500,color:"#B39DAD",marginLeft:2}}>{unit}</span>
      </div>
      <div style={{...muted,marginTop:4}}>{label}</div>
    </div>
  )
  const barRow = (key, label, value, max, dot, onClick) => (
    <button key={key} onClick={onClick} title={`${label}：${value}条`} style={{display:"flex",alignItems:"center",gap:10,
      width:"100%",background:"none",border:"none",padding:"5px 0",cursor:"pointer",fontFamily:"inherit"}}>
      <span style={{width:92,flexShrink:0,display:"flex",alignItems:"center",gap:6,fontSize:12,color:"#5D4E60",
        textAlign:"left",overflow:"hidden"}}>
        {dot && <span style={{width:8,height:8,borderRadius:4,background:dot,flexShrink:0}}/>}
        <span style={{overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{label}</span>
      </span>
      <span style={{flex:1,height:10,background:"#F7F1EC",borderRadius:4,overflow:"hidden"}}>
        <span style={{display:"block",height:"100%",width:`${Math.max(value / max * 100, 2)}%`,
          background:dot || "#C9B3C9",borderRadius:"0 4px 4px 0"}}/>
      </span>
      <span style={{width:34,flexShrink:0,textAlign:"right",fontSize:12,color:"#8A7A80",fontVariantNumeric:"tabular-nums"}}>{value}</span>
    </button>
  )

  return (
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      {/* 总览 */}
      <div style={{display:"flex",gap:8}}>
        {tile(records.length, "条", "一共记了")}
        {tile(days.length, "天", "有记录的日子")}
        {tile(longest, "天", "最长连续")}
      </div>
      <div style={{...muted,textAlign:"center",marginTop:-2}}>从 {firstDay} 开始，已经陪你 {sinceDays} 天了 ✿</div>

      {/* 每月条数 */}
      <div style={card}>
        <div style={{...cardTitle,marginBottom:4}}>每个月写了多少</div>
        <div style={{...muted,marginBottom:12,minHeight:32,lineHeight:1.5}}>
          <span style={{color:"#5D4E60",fontWeight:600}}>{monthLabel(focusMonth.key)} · {focusMonth.count}条</span>
          {focusMonth === thisMonth && lastMonth && <span>（上个月 {lastMonth.count} 条）</span>}
          <br/>
          {focusTop.length ? <>最常写：{focusTop.map((t, i) => <span key={t}>
            {i > 0 && "、"}<span style={{display:"inline-block",width:6,height:6,borderRadius:3,
              background:getTagColor(t),marginRight:3,verticalAlign:"middle"}}/>{t}</span>)}</> : "这个月还没打过标签"}
        </div>
        <div style={{display:"flex",alignItems:"flex-end",gap:2,height:120,borderBottom:"1px solid #EFE6DF"}}
          onMouseLeave={()=>setHoverMonth(null)}>
          {shownMonths.map(m => {
            const active = m.key === focusMonth.key
            return <button key={m.key} title={`${monthLabel(m.key)}：${m.count}条`}
              onMouseEnter={()=>setHoverMonth(m.key)} onFocus={()=>setHoverMonth(m.key)}
              onClick={()=> m.count && onJumpMonth(m.key)}
              style={{flex:1,height:"100%",display:"flex",flexDirection:"column",justifyContent:"flex-end",
                alignItems:"center",background:"none",border:"none",padding:0,cursor:m.count?"pointer":"default"}}>
              {(m === peak || m === thisMonth) && m.count > 0 && <span style={{fontSize:10,color:"#8A7A80",
                marginBottom:3,fontVariantNumeric:"tabular-nums"}}>{m.count}</span>}
              <span style={{width:"62%",maxWidth:22,height:`${m.count / maxMonth * 92}%`,minHeight:m.count?3:0,
                background:active?"#B98AB0":"#DDBFD6",borderRadius:"4px 4px 0 0",transition:"background 0.15s"}}/>
            </button>
          })}
        </div>
        <div style={{display:"flex",gap:2,marginTop:6}}>
          {shownMonths.map((m, i) => <span key={m.key} style={{flex:1,textAlign:"center",fontSize:10,
            color:m.key===focusMonth.key?"#5D4E60":"#C9B8BF",fontWeight:m.key===focusMonth.key?600:400}}>
            {(i === 0 || m.key.endsWith("/01")) ? `${m.key.slice(2,4)}/${Number(m.key.slice(5))}` : Number(m.key.slice(5))}
          </span>)}
        </div>
        <div style={{...muted,marginTop:10}}>点柱子可以跳到那个月的记录</div>
      </div>

      {/* 未分类 */}
      <div style={{...card,display:"flex",alignItems:"center",gap:12}}>
        <div style={{flex:1}}>
          <div style={{fontSize:13,fontWeight:700,color:"#5D4E60"}}>
            {untaggedCount ? `还有 ${untaggedCount} 条没打标签` : "所有记录都有标签了 ✿"}
          </div>
          <div style={{...muted,marginTop:3}}>
            {untaggedCount ? `占全部的 ${Math.round(untaggedCount / records.length * 100)}%，可以一次勾选好几条批量打标签` : "整整齐齐的，真好"}
          </div>
        </div>
        {untaggedCount > 0 && <button onClick={onOrganize} style={{flexShrink:0,background:"linear-gradient(135deg, #D4A5C9, #C9A5D4)",
          color:"white",border:"none",borderRadius:10,padding:"8px 14px",fontSize:12,fontWeight:600,cursor:"pointer"}}>去整理 →</button>}
      </div>

      {/* 分组占比 */}
      {groupsRanked.length > 0 && <div style={card}>
        <div style={cardTitle}>按分组看</div>
        {groupsRanked.map(g => barRow(g, g, groupCount[g], maxGroup, null, () => {
          const first = tagList.filter(t => t.group_name === g).sort((a, b) => (tagCounts[b.name]||0) - (tagCounts[a.name]||0))[0]
          if (first) onJumpTag(first.name)
        }))}
        <div style={{...muted,marginTop:8}}>一条记录带了组里任意一个标签，就算这个组一次</div>
      </div>}

      {/* 标签排行 */}
      {ranked.length > 0 && <div style={card}>
        <div style={cardTitle}>最常用的标签</div>
        {shownTags.map(t => barRow(t, t, tagCounts[t], maxTag, getTagColor(t), () => onJumpTag(t)))}
        {ranked.length > 8 && <button onClick={()=>setShowAllTags(!showAllTags)} style={{marginTop:6,fontSize:12,
          color:"#D4A5C9",background:"none",border:"none",cursor:"pointer",fontWeight:500,padding:0}}>
          {showAllTags ? "收起" : `看全部 ${ranked.length} 个标签`}
        </button>}
        <div style={{...muted,marginTop:8}}>点标签可以看它下面的所有记录</div>
      </div>}
    </div>
  )
}

/* ====== Login Screen ====== */
function LoginScreen({ onLogin }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const handleLogin = async (e) => {
    e.preventDefault()
    if (!email || !password) return
    setLoading(true); setError("")
    try {
      await signIn(email, password)
      onLogin()
    } catch (err) {
      setError("登录失败，请检查邮箱和密码")
    }
    setLoading(false)
  }

  return (
    <div style={{minHeight:"100vh",background:"#FBF6F1",display:"flex",alignItems:"center",
      justifyContent:"center",fontFamily:"'Noto Sans SC','PingFang SC',-apple-system,sans-serif",padding:20}}>
      <div style={{width:"100%",maxWidth:340,textAlign:"center"}}>
        <div style={{fontSize:48,marginBottom:8}}>✿</div>
        <h1 style={{fontSize:22,fontWeight:700,color:"#5D4E60",marginBottom:4}}>剪贴板仓库</h1>
        <p style={{fontSize:13,color:"#B39DAD",marginBottom:32}}>登录后开始使用</p>
        <div style={{background:"white",borderRadius:20,padding:28,
          boxShadow:"0 4px 24px rgba(180,160,170,0.1)",border:"1px solid #F0EAE4"}}>
          <div style={{marginBottom:16}}>
            <input value={email} onChange={e=>setEmail(e.target.value)} type="email" placeholder="邮箱"
              style={{width:"100%",padding:"12px 16px",borderRadius:12,border:"1.5px solid #EDE4DD",
                fontSize:14,outline:"none",color:"#5D4E60",background:"#FFF8F2",fontFamily:"inherit",
                boxSizing:"border-box"}}/>
          </div>
          <div style={{marginBottom:20}}>
            <input value={password} onChange={e=>setPassword(e.target.value)} type="password" placeholder="密码"
              onKeyDown={e=>{if(e.key==="Enter")handleLogin(e)}}
              style={{width:"100%",padding:"12px 16px",borderRadius:12,border:"1.5px solid #EDE4DD",
                fontSize:14,outline:"none",color:"#5D4E60",background:"#FFF8F2",fontFamily:"inherit",
                boxSizing:"border-box"}}/>
          </div>
          {error && <div style={{fontSize:12,color:"#C97070",marginBottom:12}}>{error}</div>}
          <button onClick={handleLogin} disabled={loading} style={{
            width:"100%",padding:"12px",borderRadius:12,border:"none",fontSize:14,fontWeight:600,
            background:loading?"#E8DFD8":"linear-gradient(135deg, #D4A5C9 0%, #C9A5D4 100%)",
            color:"white",cursor:loading?"default":"pointer",
            boxShadow:"0 4px 15px rgba(212,165,201,0.3)",transition:"all 0.2s"
          }}>{loading ? "登录中…" : "登录"}</button>
        </div>
      </div>
    </div>
  )
}

/* ====== Main App ====== */
function MainApp() {
  const [records, setRecords] = useState([])
  const [tagList, setTagList] = useState([])        // [{ name, color, group_name }]
  const [tagMetaReady, setTagMetaReady] = useState(true) // 数据库里有没有颜色/分组字段
  const [inputText, setInputText] = useState("")
  const [inputNotes, setInputNotes] = useState("")
  const [selectedTags, setSelectedTags] = useState([])
  const [showNotes, setShowNotes] = useState(false)
  const [imgFiles, setImgFiles] = useState([]) // { file, preview }
  const [docFiles, setDocFiles] = useState([]) // { file, name }
  // 编辑时：这条记录原有的图片/文件里，还要保留的那些（点 × 就从这里去掉）
  const [keptImages, setKeptImages] = useState([])
  const [keptFiles, setKeptFiles] = useState([])
  const [view, setView] = useState("list")
  const [filterTag, setFilterTag] = useState(null)
  const [calendarDate, setCalendarDate] = useState(null)
  const [showTagPanel, setShowTagPanel] = useState(false)
  const [showTagManager, setShowTagManager] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [previewImg, setPreviewImg] = useState(null)
  const [showFavorites, setShowFavorites] = useState(false)
  const [showAi, setShowAi] = useState(false)
  // 列表按月分段：折叠起来的月份（存在本机，下次打开还记得）。null = 还没动过，用默认（只展开最近两个月）
  const [collapsedMonths, setCollapsedMonths] = useState(() => {
    try { const s = localStorage.getItem("cw-collapsed-months"); return s ? new Set(JSON.parse(s)) : null }
    catch { return null }
  })
  // 多选 + 批量打标签
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [showBatchTag, setShowBatchTag] = useState(false)
  const [batchSaving, setBatchSaving] = useState(false)
  const [tagsExpanded, setTagsExpanded] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [showSearch, setShowSearch] = useState(false)
  const [toast, setToast] = useState({ msg: "", show: false })
  const [editing, setEditing] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef(null)
  const docRef = useRef(null)
  const searchRef = useRef(null)
  const textareaRef = useRef(null)

  const allTags = tagList.map(t => t.name)
  syncTagColors(tagList) // 让 getTagColor 用上用户自己挑的颜色

  // Load data in background - UI shows immediately
  useEffect(() => {
    (async () => {
      try {
        // 只在第一次使用时塞默认标签；之后删掉的默认标签不会再自己回来
        const [recs] = await Promise.all([fetchRecords(), seedDefaultTags(DEFAULT_TAGS)])
        const { tags, metaReady } = await fetchCustomTags()
        setRecords(recs)
        setTagList(tags)
        setTagMetaReady(metaReady)
        lastRefreshRef.current = Date.now()
      } catch (e) { console.error("Load error:", e) }
      setLoading(false)
    })()
  }, [])

  // ---- 刷新：重新拿最新的记录和标签，不重载页面（正在写的内容、选好的标签都不动）----
  const [refreshing, setRefreshing] = useState(false)
  const lastRefreshRef = useRef(0)
  const busyRef = useRef(false)      // 正在保存时不刷新，免得刚存的那条被旧数据盖掉
  const refreshingRef = useRef(false)
  busyRef.current = saving || batchSaving

  const refreshData = async (silent) => {
    if (refreshingRef.current || busyRef.current) return
    refreshingRef.current = true
    if (!silent) setRefreshing(true)
    try {
      const [recs, { tags, metaReady }] = await Promise.all([fetchRecords(), fetchCustomTags()])
      if (!busyRef.current) {
        setRecords(recs)
        setTagList(tags)
        setTagMetaReady(metaReady)
        // 别处删掉的记录，从多选里去掉
        const ids = new Set(recs.map(r => r.id))
        setSelectedIds(prev => new Set([...prev].filter(id => ids.has(id))))
      }
      lastRefreshRef.current = Date.now()
      if (!silent) flash("已刷新 ✿")
    } catch (e) {
      console.error("Refresh error:", e)
      if (!silent) flash("刷新失败，检查一下网络")
    }
    refreshingRef.current = false
    if (!silent) setRefreshing(false)
  }
  const refreshDataRef = useRef(refreshData)
  refreshDataRef.current = refreshData

  // 从后台切回来时（比如在电脑上记了一条，再打开手机），超过 30 秒没刷新就悄悄刷新一次
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefreshRef.current > 30000) {
        refreshDataRef.current(true)
      }
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [])

  // ---- 回到顶部：往下翻一段后才出现 ----
  const [showTop, setShowTop] = useState(false)
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 600)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => { if (showSearch && searchRef.current) searchRef.current.focus() }, [showSearch])

  // Auto-resize textarea with max height and scrollbar
  useEffect(() => {
    const ta = textareaRef.current
    if (!ta) return
    ta.style.height = "0px"
    const sh = ta.scrollHeight
    const maxH = 300
    ta.style.height = Math.max(72, Math.min(sh, maxH)) + "px"
    ta.style.overflowY = sh > maxH ? "auto" : "hidden"
  }, [inputText])

  // 有没有能保存的东西（编辑时，保留下来的旧图片/文件也算）
  const hasContent = !!(inputText.trim() || imgFiles.length > 0 || docFiles.length > 0 ||
    (editing && (keptImages.length > 0 || keptFiles.length > 0)))

  const flash = (msg) => {
    setToast({ msg, show: true })
    setTimeout(() => setToast(t => ({ ...t, show: false })), 1800)
  }

  const handleSave = async () => {
    if (!hasContent || saving) return
    setSaving(true)
    try {
      // Upload images
      const imageUrls = []
      for (const { file } of imgFiles) {
        const url = await uploadImage(file)
        imageUrls.push(url)
      }
      // Upload files
      const uploadedFiles = []
      for (const { file } of docFiles) {
        const info = await uploadFile(file)
        uploadedFiles.push(info)
      }
      // 编辑时：只保留没被点掉的旧图片/旧文件
      const existingImages = editing ? keptImages : []
      const existingFiles = editing ? keptFiles : []
      const allImages = [...existingImages, ...imageUrls]
      const allFiles = [...existingFiles, ...uploadedFiles]

      if (editing) {
        const updated = await updateRecord(editing.id, {
          content: inputText, tags: selectedTags, images: allImages, notes: inputNotes, files: allFiles
        })
        setRecords(prev => prev.map(r => r.id === editing.id ? updated : r))
        // 记录更新成功后，再把被点掉的旧图片/文件从云端删掉
        const removedImages = (editing.images || []).filter(u => !keptImages.includes(u))
        const removedFiles = (editing.files || []).filter(f => !keptFiles.some(k => k.url === f.url)).map(f => f.url)
        deleteStoredFiles([...removedImages, ...removedFiles])
        setEditing(null); setKeptImages([]); setKeptFiles([])
        flash("已更新 ✨")
      } else {
        const rec = await createRecord({
          content: inputText, tags: selectedTags, images: allImages, notes: inputNotes, files: allFiles
        })
        setRecords(prev => [rec, ...prev])
        flash("已保存 ✨")
      }
      setInputText(""); setInputNotes(""); setSelectedTags([]); setImgFiles([]); setDocFiles([]); setShowNotes(false)
    } catch (e) {
      console.error("Save error:", e)
      flash("保存失败，请重试")
    }
    setSaving(false)
  }

  const handlePin = async (id, pinned) => {
    try {
      const updated = await updateRecord(id, { pinned })
      setRecords(prev => prev.map(r => r.id === id ? updated : r))
    } catch (e) { flash("操作失败") }
  }

  const handleFavorite = async (id, favorited) => {
    try {
      const updated = await updateRecord(id, { favorited })
      setRecords(prev => prev.map(r => r.id === id ? updated : r))
    } catch (e) { flash("操作失败") }
  }

  const handleDelete = async (id) => {
    try {
      const rec = records.find(r => r.id === id)
      await deleteRecord(id)
      setRecords(prev => prev.filter(r => r.id !== id))
      // 记录删掉后，顺手把它的图片和文件从云端清掉，不再占空间
      if (rec) deleteStoredFiles([...(rec.images || []), ...(rec.files || []).map(f => f.url)])
      if (editing?.id === id) cancelEdit()
      flash("已删除")
    } catch (e) { flash("删除失败") }
  }

  const handleCopy = async (text) => {
    try { await navigator.clipboard.writeText(stripFormat(text)); flash("已复制 📋") }
    catch { flash("复制失败") }
  }

  const insertFormat = (marker) => {
    const ta = textareaRef.current
    if (!ta) return
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const text = inputText
    if (start === end) {
      // No selection - insert markers with placeholder
      const placeholder = marker === "**" ? "粗体文字" : "高亮文字"
      const newText = text.slice(0, start) + marker + placeholder + marker + text.slice(end)
      setInputText(newText)
      setTimeout(() => { ta.focus(); ta.setSelectionRange(start + marker.length, start + marker.length + placeholder.length) }, 0)
    } else {
      // Wrap selection
      const selected = text.slice(start, end)
      const newText = text.slice(0, start) + marker + selected + marker + text.slice(end)
      setInputText(newText)
      setTimeout(() => { ta.focus(); ta.setSelectionRange(start + marker.length, end + marker.length) }, 0)
    }
  }

  const handleEdit = (record) => {
    setEditing(record); setInputText(record.content); setInputNotes(record.notes || "")
    setSelectedTags([...record.tags]); setImgFiles([]); setDocFiles([])
    setKeptImages([...(record.images || [])]); setKeptFiles([...(record.files || [])])
    if (record.notes) setShowNotes(true)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const handleImageUpload = (e) => {
    Array.from(e.target.files).forEach(file => {
      const preview = URL.createObjectURL(file)
      setImgFiles(prev => [...prev, { file, preview }])
    })
    e.target.value = ""
  }

  const toggleTag = (tag) => setSelectedTags(prev =>
    prev.includes(tag) ? prev.filter(t=>t!==tag) : [...prev, tag]
  )

  const cancelEdit = () => {
    setEditing(null); setInputText(""); setInputNotes(""); setSelectedTags([]); setImgFiles([]); setDocFiles([]); setShowNotes(false)
    setKeptImages([]); setKeptFiles([])
  }

  const handleAddTag = async (name, group) => {
    if (allTags.includes(name)) { flash("标签已存在"); return }
    try {
      // 新标签挑一个用得最少的颜色；数据库没加字段时先不存颜色（会按名字自动配色）
      const meta = tagMetaReady ? { color: pickNewColor(tagList), group_name: group || null } : {}
      await addCustomTag(name, meta)
      setTagList(prev => [...prev, { name, color: meta.color || null, group_name: meta.group_name || null }])
    } catch (e) { flash("添加失败") }
  }

  const handleUpdateTagMeta = async (name, patch) => {
    try {
      await updateTagMeta(name, patch)
      setTagList(prev => prev.map(t => t.name === name ? { ...t, ...patch } : t))
    } catch (e) { flash("保存失败") }
  }

  const handleRenameGroup = async (oldName, newName) => {
    if (tagList.some(t => t.group_name === newName)) { flash("分组已存在"); return }
    try {
      await renameTagGroup(oldName, newName)
      setTagList(prev => prev.map(t => t.group_name === oldName ? { ...t, group_name: newName } : t))
      flash("分组已改名 ✨")
    } catch (e) { flash("改名失败") }
  }

  const handleDeleteTag = async (name) => {
    try {
      await deleteCustomTag(name)
      setTagList(prev => prev.filter(t => t.name !== name))
      // 同时从用过它的记录上摘掉，免得留下筛选里找不到的「幽灵标签」
      const affected = records.filter(r => r.tags.includes(name))
      await Promise.all(affected.map(r => updateRecord(r.id, { tags: r.tags.filter(t => t !== name) })))
      setRecords(prev => prev.map(r => r.tags.includes(name)
        ? { ...r, tags: r.tags.filter(t => t !== name) } : r))
      setSelectedTags(prev => prev.filter(t => t !== name))
      if (filterTag === name) setFilterTag(null)
      flash(affected.length ? `已删除，${affected.length}条记录已摘掉这个标签` : "已删除")
    } catch (e) { flash("删除失败") }
  }

  const handleRenameTag = async (oldName, newName) => {
    if (allTags.includes(newName)) { flash("标签已存在"); return }
    try {
      // 改名前记住现在的颜色，免得自动配色的标签改名后变色
      const keepColor = getTagColor(oldName)
      const old = tagList.find(t => t.name === oldName)
      await renameCustomTag(oldName, newName)
      if (tagMetaReady && !old?.color) await updateTagMeta(newName, { color: keepColor })
      setTagList(prev => prev.map(t => t.name === oldName
        ? { ...t, name: newName, color: t.color || (tagMetaReady ? keepColor : null) } : t))
      // Update records that use this tag
      const affected = records.filter(r => r.tags.includes(oldName))
      for (const r of affected) {
        const newTags = r.tags.map(t => t === oldName ? newName : t)
        await updateRecord(r.id, { tags: newTags })
      }
      setRecords(prev => prev.map(r => r.tags.includes(oldName)
        ? { ...r, tags: r.tags.map(t => t === oldName ? newName : t) } : r))
      setSelectedTags(prev => prev.map(t => t === oldName ? newName : t))
      if (filterTag === oldName) setFilterTag(newName)
      flash("已重命名 ✨")
    } catch (e) { flash("重命名失败") }
  }

  // Filter & sort
  const displayRecords = records
    .filter(r => {
      if (showFavorites && !r.favorited) return false
      if (!matchTagFilter(r, filterTag)) return false
      if (calendarDate && fmt(r.created_at) !== calendarDate) return false
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase()
        if (!r.content.toLowerCase().includes(q) && !r.tags.some(t=>t.toLowerCase().includes(q)) && !(r.notes||"").toLowerCase().includes(q)) return false
      }
      return true
    })
    .sort((a, b) => {
      if (a.pinned && !b.pinned) return -1
      if (!a.pinned && b.pinned) return 1
      return new Date(b.created_at) - new Date(a.created_at)
    })

  const tagCounts = {}
  records.forEach(r => r.tags.forEach(t => { tagCounts[t] = (tagCounts[t]||0)+1 }))
  const untaggedCount = records.filter(r => r.tags.length === 0).length

  // ---- 按月分段 ----
  const filtersActive = !!(filterTag || calendarDate || searchQuery.trim() || showFavorites)
  const allMonthKeys = [...new Set(records.map(r => monthKey(r.created_at)))].sort().reverse()
  const pinnedRecs = displayRecords.filter(r => r.pinned)
  const monthSections = []
  displayRecords.filter(r => !r.pinned).forEach(r => {
    const k = monthKey(r.created_at)
    const last = monthSections[monthSections.length - 1]
    if (last && last.key === k) last.records.push(r)
    else monthSections.push({ key: k, records: [r] })
  })
  // 有筛选/搜索时全部展开，免得结果被折叠藏起来
  const isMonthCollapsed = (k) => !filtersActive &&
    (collapsedMonths ? collapsedMonths.has(k) : allMonthKeys.indexOf(k) >= 2)
  const saveCollapsed = (set) => {
    setCollapsedMonths(set)
    try { localStorage.setItem("cw-collapsed-months", JSON.stringify([...set])) } catch {}
  }
  const toggleMonth = (k) => {
    const next = new Set(collapsedMonths ?? allMonthKeys.slice(2))
    next.has(k) ? next.delete(k) : next.add(k)
    saveCollapsed(next)
  }
  const monthTopTags = (recs, n) => {
    const c = {}
    recs.forEach(r => r.tags.forEach(t => { c[t] = (c[t] || 0) + 1 }))
    return Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, n)
  }

  // ---- 从回顾页跳回列表 ----
  const resetToList = () => {
    setView("list"); setCalendarDate(null); setShowFavorites(false); setShowTagPanel(false)
    setFilterTag(null); setSearchQuery(""); setShowSearch(false)
  }
  const jumpToMonth = (k) => {
    resetToList()
    const next = new Set(collapsedMonths ?? allMonthKeys.slice(2)); next.delete(k); saveCollapsed(next)
    setTimeout(() => document.getElementById(`month-${k.replace("/", "-")}`)
      ?.scrollIntoView({ block: "start" }), 80)
  }
  // 跳到记录列表那里（筛选面板在上面，记录在下面，直接滚到记录）
  const scrollToRecords = () => setTimeout(() => document.getElementById("records-top")
    ?.scrollIntoView({ block: "start" }), 80)
  const jumpToTag = (tag) => {
    resetToList(); setShowTagPanel(true); setFilterTag(tag)
    scrollToRecords()
  }
  const startOrganize = () => {
    resetToList(); setShowTagPanel(true); setFilterTag(UNTAGGED)
    setSelectMode(true); setSelectedIds(new Set())
    scrollToRecords()
  }

  // ---- 多选 + 批量打标签 ----
  const toggleSelect = (id) => setSelectedIds(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next
  })
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); setShowBatchTag(false) }
  const allShownSelected = displayRecords.length > 0 && displayRecords.every(r => selectedIds.has(r.id))
  const toggleSelectAllShown = () => setSelectedIds(allShownSelected ? new Set() : new Set(displayRecords.map(r => r.id)))

  const handleBatchAddTags = async (tagsToAdd) => {
    if (tagsToAdd.length === 0 || selectedIds.size === 0 || batchSaving) return
    setBatchSaving(true)
    const targets = records.filter(r => selectedIds.has(r.id))
      .map(r => ({ r, tags: [...r.tags, ...tagsToAdd.filter(t => !r.tags.includes(t))] }))
      .filter(x => x.tags.length !== x.r.tags.length)
    const done = new Map()
    try {
      // 每次 10 条，免得一下子发太多请求
      for (let i = 0; i < targets.length; i += 10) {
        const chunk = targets.slice(i, i + 10)
        await Promise.all(chunk.map(async ({ r, tags }) => {
          await updateRecord(r.id, { tags }); done.set(r.id, tags)
        }))
      }
      flash(`已给 ${selectedIds.size} 条记录打上标签 ✨`)
      exitSelectMode()
    } catch (e) {
      flash(done.size ? `部分失败：成功 ${done.size} 条，请重试剩下的` : "打标签失败，请重试")
    }
    if (done.size) setRecords(prev => prev.map(r => done.has(r.id) ? { ...r, tags: done.get(r.id) } : r))
    setBatchSaving(false)
  }


  return (
    <div style={{minHeight:"100vh",background:"#FBF6F1",maxWidth:520,margin:"0 auto",position:"relative"}}>
      {/* Header */}
      <div className="app-header" style={{
        padding:"20px 20px 0",background:"linear-gradient(180deg, #F5EDE8 0%, #FBF6F1 100%)",
        position:"sticky",top:0,zIndex:30
      }}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
          <h1 style={{margin:0,fontSize:22,fontWeight:700,color:"#5D4E60",letterSpacing:-0.5}}>✿ 剪贴板仓库</h1>
          <div style={{display:"flex",gap:4,alignItems:"center"}}>
            <button onClick={()=>{setShowSearch(!showSearch);if(showSearch)setSearchQuery("")}} style={{
              padding:"6px 8px",borderRadius:10,border:"none",
              background:showSearch?"#5D4E60":"transparent",color:showSearch?"white":"#B39DAD",
              cursor:"pointer",display:"flex",alignItems:"center",transition:"all 0.2s"
            }}><I.Search/></button>
            <button onClick={()=>refreshData(false)} disabled={refreshing} title="刷新" style={{
              padding:"6px 8px",borderRadius:10,border:"none",background:"transparent",
              color:"#B39DAD",cursor:refreshing?"default":"pointer",display:"flex",alignItems:"center"
            }}><span style={{display:"flex",animation:refreshing?"spin 0.8s linear infinite":"none"}}><I.Refresh/></span></button>
            <button onClick={()=>setShowExport(true)} style={{
              padding:"6px 8px",borderRadius:10,border:"none",background:"transparent",
              color:"#B39DAD",cursor:"pointer",display:"flex",alignItems:"center"
            }}><I.Export/></button>
            <button onClick={()=>setShowAi(true)} style={{
              padding:"6px 8px",borderRadius:10,border:"none",
              background:"transparent",color:"#B39DAD",
              cursor:"pointer",display:"flex",alignItems:"center",transition:"all 0.2s"
            }}><I.Ai/></button>
          </div>
        </div>

        {showSearch && <div style={{marginBottom:12,animation:"slideIn 0.2s ease"}}>
          <div style={{display:"flex",alignItems:"center",gap:8,background:"white",
            borderRadius:12,padding:"8px 14px",border:"1.5px solid #EDE4DD",
            boxShadow:"0 2px 10px rgba(180,160,170,0.08)"}}>
            <I.Search/>
            <input ref={searchRef} value={searchQuery} onChange={e=>setSearchQuery(e.target.value)}
              placeholder="搜索内容或标签…" style={{
                flex:1,border:"none",outline:"none",fontSize:14,color:"#5D4E60",
                background:"transparent",fontFamily:"inherit"}}/>
            {searchQuery && <button onClick={()=>setSearchQuery("")} style={{
              background:"none",border:"none",cursor:"pointer",color:"#C9B8BF",padding:2,display:"flex"
            }}><I.Close/></button>}
          </div>
          {searchQuery.trim() && <div style={{fontSize:11,color:"#B39DAD",marginTop:6,fontWeight:500,paddingLeft:4}}>
            找到 {displayRecords.length} 条结果
          </div>}
        </div>}

        <div style={{display:"flex",gap:4,marginBottom:8}}>
          <button onClick={()=>{setView("list");setCalendarDate(null);setShowFavorites(false);setShowTagPanel(false);setFilterTag(null)}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:view==="list"&&!showFavorites&&!showTagPanel?"#5D4E60":"transparent",
            color:view==="list"&&!showFavorites&&!showTagPanel?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,transition:"all 0.2s"}}>列表</button>
          <button onClick={()=>{setShowFavorites(true);setView("list");setCalendarDate(null);setShowTagPanel(false);setFilterTag(null)}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:showFavorites?"#E88CA5":"transparent",color:showFavorites?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,transition:"all 0.2s"}}>♥ 收藏</button>
          <button onClick={()=>{setView("calendar");setShowFavorites(false);setShowTagPanel(false);setFilterTag(null)}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:view==="calendar"?"#5D4E60":"transparent",color:view==="calendar"?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,display:"flex",alignItems:"center",gap:4,transition:"all 0.2s"
          }}><I.Cal/> 日历</button>
          <button onClick={()=>{setShowTagPanel(true);setView("list");setCalendarDate(null);setShowFavorites(false);if(filterTag===UNTAGGED)setFilterTag(null)}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:showTagPanel?"#5D4E60":"transparent",color:showTagPanel?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,display:"flex",alignItems:"center",gap:4,transition:"all 0.2s"
          }}><I.Tag/> 标签</button>
          <button onClick={()=>{setView("review");setShowFavorites(false);setShowTagPanel(false);setFilterTag(null);setCalendarDate(null);exitSelectMode();window.scrollTo({top:0})}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:view==="review"?"#5D4E60":"transparent",color:view==="review"?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,display:"flex",alignItems:"center",gap:4,transition:"all 0.2s"
          }}><I.Chart/> 回顾</button>
        </div>
      </div>

      {/* Input */}
      {view!=="review" && <div style={{padding:"12px 20px 0"}}>
        <div style={{background:"#FFFFFF",borderRadius:18,padding:16,
          border:editing?"1.5px solid #D4A5C9":"1px solid #F0EAE4",
          boxShadow:"0 4px 20px rgba(180,160,170,0.08)",transition:"border-color 0.3s"}}>
          {editing && <div style={{fontSize:11,color:"#D4A5C9",marginBottom:8,fontWeight:600,
            display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span>编辑模式</span>
            <button onClick={cancelEdit} style={{background:"none",border:"none",color:"#B39DAD",
              cursor:"pointer",fontSize:11,textDecoration:"underline"}}>取消</button>
          </div>}
          <textarea ref={textareaRef} value={inputText} onChange={e=>setInputText(e.target.value)}
            placeholder="写点什么…"
            style={{width:"100%",border:"none",outline:"none",resize:"none",overflow:"hidden",
              fontSize:14,lineHeight:1.75,color:"#4A3F4A",background:"transparent",
              fontFamily:"inherit",minHeight:72}}/>
          {/* New image previews */}
          {imgFiles.length > 0 && <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:8}}>
            {imgFiles.map((img,i) => <div key={i} style={{position:"relative"}}>
              <img src={img.preview} style={{width:56,height:56,objectFit:"cover",borderRadius:10,border:"1px solid #F0E6DF"}}/>
              <button onClick={()=>setImgFiles(prev=>prev.filter((_,j)=>j!==i))} style={{
                position:"absolute",top:-4,right:-4,width:18,height:18,borderRadius:9,
                background:"#D4A5C9",color:"white",border:"none",cursor:"pointer",fontSize:10,
                display:"flex",alignItems:"center",justifyContent:"center"}}>×</button>
            </div>)}
          </div>}
          {/* Existing images when editing (点 × 去掉，点「更新」后生效) */}
          {editing && keptImages.length > 0 && <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:8}}>
            {keptImages.map(img => <div key={img} style={{position:"relative"}}>
              <img src={img} style={{width:56,height:56,objectFit:"cover",borderRadius:10,border:"1px solid #F0E6DF"}}/>
              <button onClick={()=>setKeptImages(prev=>prev.filter(u=>u!==img))} title="移除这张图" style={{
                position:"absolute",top:-4,right:-4,width:18,height:18,borderRadius:9,
                background:"#D4A5C9",color:"white",border:"none",cursor:"pointer",fontSize:10,
                display:"flex",alignItems:"center",justifyContent:"center"}}>×</button>
            </div>)}
          </div>}
          {/* Pending doc files */}
          {docFiles.length > 0 && <div style={{display:"flex",flexDirection:"column",gap:4,marginTop:8}}>
            {docFiles.map((f,i) => <div key={i} style={{display:"flex",alignItems:"center",gap:8,
              padding:"6px 10px",background:"#F5EDE8",borderRadius:8,fontSize:12,color:"#5D4E60"}}>
              <I.File/><span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{f.name}</span>
              <button onClick={()=>setDocFiles(prev=>prev.filter((_,j)=>j!==i))} style={{
                background:"none",border:"none",cursor:"pointer",color:"#D4B8B8",fontSize:14,padding:0}}>×</button>
            </div>)}
          </div>}
          {/* Existing files when editing */}
          {editing && keptFiles.length > 0 && <div style={{display:"flex",flexDirection:"column",gap:4,marginTop:8}}>
            {keptFiles.map(f => <div key={f.url} style={{display:"flex",alignItems:"center",gap:8,
              padding:"6px 10px",background:"#F0EAE4",borderRadius:8,fontSize:12,color:"#8A7A6D"}}>
              <I.File/><span style={{flex:1,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{f.name}</span>
              <button onClick={()=>setKeptFiles(prev=>prev.filter(k=>k.url!==f.url))} title="移除这个文件" style={{
                background:"none",border:"none",cursor:"pointer",color:"#D4B8B8",fontSize:14,padding:0}}>×</button>
            </div>)}
          </div>}
          {/* Tags */}
          <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:10,paddingTop:10,borderTop:"1px solid #F5EDE8"}}>
            <button onClick={()=>setShowNotes(!showNotes)} style={{
              padding:"4px 10px",borderRadius:8,fontSize:12,border:"none",cursor:"pointer",
              background:showNotes||inputNotes?"#E8C07C20":"#F5EDE8",
              color:showNotes||inputNotes?"#E8A87C":"#C9B8BF",fontWeight:500,
              display:"flex",alignItems:"center",gap:3,transition:"all 0.2s"
            }}>✎ 备注{inputNotes?" ·":"" }</button>
            {(() => {
              // Sort tags by usage frequency
              const sorted = [...allTags].sort((a, b) => (tagCounts[b]||0) - (tagCounts[a]||0))
              // Always show selected tags + top 5
              const SHOW_COUNT = 5
              const topTags = sorted.slice(0, SHOW_COUNT)
              const restTags = sorted.slice(SHOW_COUNT)
              // Selected tags not in top should still show
              const extraSelected = selectedTags.filter(t => !topTags.includes(t))
              // 展开时，标签都在下面的选择器里（能搜、按组显示），这一行就不再重复列出
              const visibleTags = tagsExpanded ? [] : [...topTags, ...extraSelected]
              const hiddenCount = restTags.filter(t => !selectedTags.includes(t)).length

              return <>
                {visibleTags.map(tag => {
                  const active = selectedTags.includes(tag)
                  return <button key={tag} onClick={()=>toggleTag(tag)} style={{
                    padding:"4px 12px",borderRadius:8,fontSize:12,fontWeight:500,border:"none",cursor:"pointer",
                    transition:"all 0.2s",background:active?getTagColor(tag):`${getTagColor(tag)}12`,
                    color:active?"white":getTagColor(tag)
                  }}>{tag}</button>
                })}
                {!tagsExpanded && <button onClick={()=>setTagsExpanded(true)} style={{
                  padding:"4px 10px",borderRadius:8,fontSize:12,border:"1.5px dashed #DDD4CE",
                  background:"none",cursor:"pointer",color:"#C9B8BF",fontWeight:500,
                  display:"flex",alignItems:"center",gap:4
                }}><I.Search/> {hiddenCount > 0 ? `全部标签 +${hiddenCount}` : "找标签"}</button>}
                {tagsExpanded && <>
                  {selectedTags.length > 0 && <span style={{fontSize:12,color:"#B39DAD",alignSelf:"center",padding:"0 2px"}}>
                    已选 {selectedTags.length} 个
                  </span>}
                  <button onClick={()=>setTagsExpanded(false)} style={{
                    padding:"4px 10px",borderRadius:8,fontSize:12,border:"none",
                    background:"#F5EDE8",cursor:"pointer",color:"#B39DAD",fontWeight:500
                  }}>收起</button>
                </>}
              </>
            })()}
            <button onClick={()=>setShowTagManager(true)} style={{
              padding:"4px 10px",borderRadius:8,fontSize:12,border:"1.5px dashed #DDD4CE",
              background:"none",cursor:"pointer",color:"#C9B8BF",display:"flex",alignItems:"center",gap:2
            }}><I.Plus/> 管理</button>
          </div>
          {/* 展开后：能搜索、按分组显示的完整标签选择器 */}
          {tagsExpanded && <div style={{marginTop:10,animation:"slideIn 0.2s ease"}}>
            <TagPicker tagList={tagList} counts={tagCounts} autoFocus
              isActive={t => selectedTags.includes(t)} onToggle={toggleTag}/>
          </div>}
          {/* Notes */}
          {showNotes && <div style={{marginTop:10,animation:"slideIn 0.2s ease"}}>
            <input value={inputNotes} onChange={e=>setInputNotes(e.target.value)}
              placeholder="备注：来源、用途、心情…（复制时不会带上）"
              style={{width:"100%",padding:"8px 12px",borderRadius:10,
                border:"1.5px solid #F0E6DF",fontSize:12,color:"#8A7A6D",
                background:"#FFFBF5",outline:"none",fontFamily:"inherit"}}/>
          </div>}
          {/* Actions */}
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:12}}>
            <div style={{display:"flex",gap:2,alignItems:"center"}}>
              <FormatTools text={inputText} onFormat={setInputText}/>
              <button onClick={()=>insertFormat("**")} title="加粗" style={{
                background:"none",border:"none",cursor:"pointer",color:"#B39DAD",
                padding:"4px 6px",borderRadius:6,fontSize:13,fontWeight:800,fontFamily:"serif",
                lineHeight:1
              }}>B</button>
              <button onClick={()=>insertFormat("==")} title="高亮" style={{
                background:"none",border:"none",cursor:"pointer",color:"#B39DAD",
                padding:"4px 6px",borderRadius:6,fontSize:11,fontWeight:600,lineHeight:1,
                display:"flex",alignItems:"center"
              }}><span style={{background:"#FCEABB",borderRadius:2,padding:"1px 4px"}}>H</span></button>
              <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={handleImageUpload}/>
              <button onClick={()=>fileRef.current?.click()} style={{
                background:"none",border:"none",cursor:"pointer",color:"#B39DAD",
                padding:6,borderRadius:8,display:"flex",alignItems:"center",gap:4,fontSize:12
              }}><I.Img/> 图片</button>
              <input ref={docRef} type="file" accept=".md,.doc,.docx,.pdf,.txt,.csv,.json,.xlsx" multiple hidden
                onChange={e=>{Array.from(e.target.files).forEach(f=>setDocFiles(prev=>[...prev,{file:f,name:f.name}]));e.target.value=""}}/>
              <button onClick={()=>docRef.current?.click()} style={{
                background:"none",border:"none",cursor:"pointer",color:"#B39DAD",
                padding:6,borderRadius:8,display:"flex",alignItems:"center",gap:4,fontSize:12
              }}><I.Clip/> 文件</button>
              {inputText.length > 0 && <span style={{fontSize:11,color:"#C9B8BF",fontWeight:500,
                marginLeft:4}}>{stripFormat(inputText).length}字</span>}
            </div>
            <button onClick={handleSave} disabled={saving} style={{
              background: hasContent ? "linear-gradient(135deg, #D4A5C9 0%, #C9A5D4 100%)" : "#E8DFD8",
              color:"white",border:"none",borderRadius:12,padding:"8px 24px",fontSize:13,fontWeight:600,
              cursor: hasContent && !saving ? "pointer" : "default",
              transition:"all 0.25s",boxShadow: hasContent ? "0 4px 15px rgba(212,165,201,0.3)" : "none",
              opacity: saving ? 0.7 : 1
            }}>{saving ? "保存中…" : editing ? "更新" : "保存"}</button>
          </div>
        </div>
      </div>}

      {/* Tag Panel */}
      {showTagPanel && <div style={{padding:"12px 20px 0",animation:"slideIn 0.25s ease"}}>
        <div style={{background:"#FFFFFF",borderRadius:16,padding:14,border:"1px solid #F0EAE4"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <span style={{fontSize:12,color:"#B39DAD",fontWeight:600}}>按标签筛选</span>
            {filterTag && <button onClick={()=>setFilterTag(null)} style={{
              fontSize:11,color:"#D4A5C9",background:"none",border:"none",cursor:"pointer",textDecoration:"underline"
            }}>清除筛选</button>}
          </div>
          {untaggedCount > 0 && <button onClick={()=>setFilterTag(filterTag===UNTAGGED?null:UNTAGGED)} style={{
            padding:"4px 12px",borderRadius:8,fontSize:12,fontWeight:500,cursor:"pointer",marginBottom:10,
            border:filterTag===UNTAGGED?"1.5px solid #8A7A80":"1.5px dashed #D8CCD1",
            background:filterTag===UNTAGGED?"#8A7A80":"transparent",color:filterTag===UNTAGGED?"white":"#8A7A80",
            display:"flex",alignItems:"center",gap:4
          }}>未分类<span style={{fontSize:10,opacity:0.8}}>{untaggedCount}</span></button>}
          {filterTag===UNTAGGED && !selectMode && <div style={{fontSize:11,color:"#A89585",marginBottom:10}}>
            点下面的「多选」，勾几条一起打标签会快很多
          </div>}
          <TagPicker tagList={tagList} counts={tagCounts} showCounts
            isActive={t => filterTag === t} onToggle={t => setFilterTag(filterTag === t ? null : t)}/>
        </div>
      </div>}

      {/* Calendar */}
      {view==="calendar" && <div style={{padding:"12px 20px 0",animation:"slideIn 0.25s ease"}}>
        <div style={{background:"#FFFFFF",borderRadius:16,padding:16,border:"1px solid #F0EAE4"}}>
          <CalendarView records={records} selectedDate={calendarDate}
            onSelectDate={d=>setCalendarDate(calendarDate===d?null:d)}/>
        </div>
        {calendarDate && <div style={{marginTop:8,fontSize:12,color:"#B39DAD",fontWeight:500,
          display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span>📅 {calendarDate} 的记录</span>
          <button onClick={()=>setCalendarDate(null)} style={{
            fontSize:11,color:"#D4A5C9",background:"none",border:"none",cursor:"pointer",textDecoration:"underline"
          }}>查看全部</button>
        </div>}
      </div>}

      {/* Review */}
      {view==="review" && <div style={{padding:"12px 20px 24px",animation:"slideIn 0.25s ease"}}>
        {loading ? <div style={{textAlign:"center",padding:"48px 20px",color:"#D4A5C9",fontSize:13}}>加载中…</div>
          : <ReviewView records={records} tagList={tagList} tagCounts={tagCounts} untaggedCount={untaggedCount}
              onJumpMonth={jumpToMonth} onJumpTag={jumpToTag} onOrganize={startOrganize}/>}
      </div>}

      {/* Records */}
      {view!=="review" && <div id="records-top" style={{padding:"12px 20px 24px",scrollMarginTop:110}}>
        {/* 工具条：条数 + 多选 */}
        {!loading && displayRecords.length > 0 && <div style={{display:"flex",justifyContent:"space-between",
          alignItems:"center",marginBottom:10,minHeight:24}}>
          {selectMode ? <>
            <span style={{fontSize:12,color:"#5D4E60",fontWeight:600}}>已选 {selectedIds.size} 条</span>
            <span style={{display:"flex",gap:12}}>
              <button onClick={toggleSelectAllShown} style={{fontSize:12,color:"#D4A5C9",background:"none",
                border:"none",cursor:"pointer",fontWeight:500}}>{allShownSelected ? "全不选" : `全选这 ${displayRecords.length} 条`}</button>
              <button onClick={exitSelectMode} style={{fontSize:12,color:"#B39DAD",background:"none",
                border:"none",cursor:"pointer",fontWeight:500}}>完成</button>
            </span>
          </> : <>
            <span style={{fontSize:12,color:"#B39DAD",fontWeight:500}}>
              {filtersActive ? `共 ${displayRecords.length} 条记录` : ""}
            </span>
            <button onClick={()=>{setSelectMode(true);setSelectedIds(new Set())}} style={{fontSize:12,color:"#B39DAD",
              background:"none",border:"none",cursor:"pointer",fontWeight:500,display:"flex",alignItems:"center",gap:4}}>
              <I.Check/> 多选
            </button>
          </>}
        </div>}
        {loading ? (
          <div style={{textAlign:"center",padding:"48px 20px",color:"#D4A5C9",fontSize:13}}>
            加载中…
          </div>
        ) : displayRecords.length===0 ? (
          <div style={{textAlign:"center",padding:"48px 20px",color:"#C9B8BF",fontSize:13}}>
            {records.length===0 ? "还没有记录，写点什么吧 ✿"
              : filterTag===UNTAGGED ? "所有记录都有标签了 ✿" : "没有找到匹配的记录"}
          </div>
        ) : <div style={{display:"flex",flexDirection:"column",gap:18}}>
          {/* 置顶的单独放最上面 */}
          {pinnedRecs.length > 0 && <div style={{display:"flex",flexDirection:"column",gap:10}}>
            {pinnedRecs.map((r,i) => (
              <div key={r.id} style={{animation:`slideIn 0.25s ease ${Math.min(i,10)*0.03}s both`}}>
                <RecordCard record={r} onPin={handlePin} onFavorite={handleFavorite} onDelete={handleDelete}
                  onCopy={handleCopy} onEdit={handleEdit} onPreview={setPreviewImg} sq={searchQuery.trim()}
                  selectMode={selectMode} selected={selectedIds.has(r.id)} onSelect={toggleSelect}/>
              </div>
            ))}
          </div>}
          {/* 其余按月分段 */}
          {monthSections.map(sec => {
            const collapsed = isMonthCollapsed(sec.key)
            const top = monthTopTags(sec.records, 3)
            return <div key={sec.key} id={`month-${sec.key.replace("/", "-")}`} style={{scrollMarginTop:140}}>
              <button onClick={()=>toggleMonth(sec.key)} disabled={filtersActive} style={{
                width:"100%",display:"flex",alignItems:"center",gap:8,background:"none",border:"none",
                padding:"2px 2px 8px",cursor:filtersActive?"default":"pointer",fontFamily:"inherit",
                borderBottom:"1px solid #EFE6DF",marginBottom:collapsed?0:10
              }}>
                {!filtersActive && <span style={{color:"#C9B8BF",display:"flex",transition:"transform 0.2s",
                  transform:collapsed?"rotate(0deg)":"rotate(90deg)"}}><I.Right/></span>}
                <span style={{fontSize:14,fontWeight:700,color:"#5D4E60"}}>{monthLabel(sec.key)}</span>
                <span style={{fontSize:12,color:"#B39DAD",fontWeight:500}}>{sec.records.length}条</span>
                <span style={{flex:1}}/>
                {top.map(t => <span key={t} style={{display:"flex",alignItems:"center",gap:3,fontSize:11,
                  color:"#A8979E",whiteSpace:"nowrap"}}>
                  <span style={{width:6,height:6,borderRadius:3,background:getTagColor(t)}}/>{t}
                </span>)}
              </button>
              {!collapsed && <div style={{display:"flex",flexDirection:"column",gap:10}}>
                {sec.records.map((r,i) => (
                  <div key={r.id} style={{animation:`slideIn 0.25s ease ${Math.min(i,10)*0.03}s both`}}>
                    <RecordCard record={r} onPin={handlePin} onFavorite={handleFavorite} onDelete={handleDelete}
                      onCopy={handleCopy} onEdit={handleEdit} onPreview={setPreviewImg} sq={searchQuery.trim()}
                      selectMode={selectMode} selected={selectedIds.has(r.id)} onSelect={toggleSelect}/>
                  </div>
                ))}
              </div>}
            </div>
          })}
        </div>}
      </div>}

      {/* 多选时的底部操作条 */}
      {selectMode && view!=="review" && <div style={{position:"fixed",left:0,right:0,bottom:16,zIndex:60,
        display:"flex",justifyContent:"center",padding:"0 16px",pointerEvents:"none"}}>
        <div style={{pointerEvents:"auto",width:"100%",maxWidth:480,background:"#5D4E60",borderRadius:16,
          padding:"10px 12px 10px 18px",display:"flex",alignItems:"center",gap:10,
          boxShadow:"0 8px 30px rgba(93,78,96,0.3)"}}>
          <span style={{flex:1,fontSize:13,color:"#FFF8F0",fontWeight:500}}>
            {selectedIds.size ? `已选 ${selectedIds.size} 条` : "点卡片来选择"}
          </span>
          <button onClick={exitSelectMode} style={{background:"none",border:"none",color:"#D9CCD3",
            fontSize:13,cursor:"pointer",padding:"6px 8px"}}>取消</button>
          <button onClick={()=>selectedIds.size && setShowBatchTag(true)} style={{
            background:selectedIds.size?"linear-gradient(135deg, #D4A5C9, #C9A5D4)":"#7A6A7D",
            color:"white",border:"none",borderRadius:10,padding:"8px 16px",fontSize:13,fontWeight:600,
            cursor:selectedIds.size?"pointer":"default"}}>打标签</button>
        </div>
      </div>}
      {showBatchTag && <BatchTagSheet tagList={tagList} tagCounts={tagCounts} count={selectedIds.size}
        saving={batchSaving} onApply={handleBatchAddTags} onClose={()=>setShowBatchTag(false)}/>}

      <div className="app-bottom" style={{
        padding:selectMode?"12px 20px 90px":"12px 20px 20px",textAlign:"center",fontSize:11,color:"#C9B8BF",fontWeight:500
      }}>共 {records.length} 条记录 · {allTags.length} 个标签 · {records.filter(r=>r.pinned).length} 置顶 · {records.filter(r=>r.favorited).length} 收藏
        <br/><button onClick={()=>signOut()} style={{fontSize:11,color:"#C9B8BF",background:"none",
          border:"none",cursor:"pointer",marginTop:4,textDecoration:"underline"}}>退出登录</button>
      </div>

      {/* 回到顶部：贴着内容区右边；多选时往上挪，不挡底部操作栏 */}
      <button onClick={()=>window.scrollTo({ top: 0, behavior: "smooth" })} title="回到顶部" aria-label="回到顶部" style={{
        position:"fixed",zIndex:55,
        right:"max(16px, calc((100vw - 520px) / 2 + 16px))",
        bottom:`calc(${selectMode && view!=="review" ? 84 : 24}px + env(safe-area-inset-bottom, 0px))`,
        width:42,height:42,borderRadius:21,border:"1px solid #EDE2DC",
        background:"rgba(255,251,247,0.95)",color:"#B39DAD",cursor:"pointer",
        display:"flex",alignItems:"center",justifyContent:"center",
        boxShadow:"0 4px 16px rgba(180,160,170,0.25)",backdropFilter:"blur(6px)",
        opacity:showTop?1:0,transform:`translateY(${showTop?0:12}px)`,
        pointerEvents:showTop?"auto":"none",transition:"opacity 0.25s, transform 0.25s, bottom 0.25s"
      }}><I.Up/></button>

      <Toast message={toast.msg} visible={toast.show} bottom={selectMode ? 90 : 40}/>
      {showTagManager && <TagManager tagList={tagList} tagCounts={tagCounts} metaReady={tagMetaReady}
        onAdd={handleAddTag} onDelete={handleDeleteTag} onRename={handleRenameTag}
        onUpdateMeta={handleUpdateTagMeta} onRenameGroup={handleRenameGroup}
        onClose={()=>setShowTagManager(false)}/>}
      {showExport && <ExportModal records={records} filterTag={filterTag}
        calendarDate={calendarDate} onClose={()=>setShowExport(false)}/>}
      {showAi && <AiChat records={records} allTags={allTags} onClose={()=>setShowAi(false)}/>}
      {previewImg && <div onClick={()=>setPreviewImg(null)} style={{
        position:"fixed",inset:0,background:"rgba(30,25,30,0.9)",zIndex:9999,
        display:"flex",alignItems:"center",justifyContent:"center",
        padding:16
      }}>
        <img src={previewImg} style={{
          maxWidth:"92vw",maxHeight:"85vh",borderRadius:8,objectFit:"contain"
        }}/>
        <button onClick={()=>setPreviewImg(null)} style={{
          position:"fixed",top:16,right:16,background:"rgba(255,255,255,0.2)",
          border:"none",borderRadius:20,width:40,height:40,cursor:"pointer",
          display:"flex",alignItems:"center",justifyContent:"center",color:"white",
          fontSize:20,zIndex:10000
        }}>✕</button>
      </div>}
    </div>
  )
}

/* ====== Auth Wrapper ====== */
export default function App() {
  const [session, setSession] = useState(null)
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    getSession().then(s => { setSession(s); setChecking(false) })
    const { data: { subscription } } = onAuthChange(s => setSession(s))
    return () => subscription.unsubscribe()
  }, [])

  if (checking) {
    return <div style={{height:"100vh",display:"flex",alignItems:"center",justifyContent:"center",
      background:"#FBF6F1",fontFamily:"'Noto Sans SC',sans-serif"}}>
      <div style={{color:"#D4A5C9",fontSize:14}}>加载中…</div>
    </div>
  }

  if (!session) {
    return <LoginScreen onLogin={() => {}} />
  }

  return <MainApp />
}
