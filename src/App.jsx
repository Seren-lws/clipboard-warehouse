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
  Clip: () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>,
}

/* ====== Toast ====== */
function Toast({ message, visible }) {
  return <div style={{
    position:"fixed",bottom:40,left:"50%",transform:`translateX(-50%) translateY(${visible?0:20}px)`,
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
    if (filterTag && !r.tags.includes(filterTag)) return false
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
      if (filterTag) label = `标签_${filterTag}`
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
  const filterLabel = filterTag ? `标签「${filterTag}」` : calendarDate || ""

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
function RecordCard({ record, onPin, onFavorite, onDelete, onCopy, onEdit, onPreview, sq }) {
  const [exp, setExp] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  const isLong = record.content.length > 150
  // 搜索时自动展开全文，免得命中的字被截在「…」后面
  const showFull = exp || !!sq
  const txt = isLong && !showFull ? record.content.slice(0,150)+"…" : record.content

  return (
    <div style={{
      background:record.pinned?"#FFFBF7":"#FFFFFF",borderRadius:16,padding:"16px 18px",
      border:record.pinned?"1.5px solid #E8D5C4":"1px solid #F0EAE4",
      boxShadow:record.pinned?"0 4px 20px rgba(212,165,201,0.1)":"0 2px 8px rgba(180,160,170,0.06)",
      transition:"all 0.25s",position:"relative"
    }}>
      {record.pinned && <div style={{
        position:"absolute",top:-1,right:16,background:"#D4A5C9",color:"white",
        fontSize:9,padding:"2px 8px 4px",borderRadius:"0 0 6px 6px",fontWeight:600,letterSpacing:1
      }}>置顶</div>}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
        <span style={{fontSize:11,color:"#B5A1A8",fontWeight:500}}>{fmtFull(record.created_at)}</span>
        <div style={{display:"flex",gap:2}}>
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
        </div>
      </div>
      <div style={{fontSize:14,lineHeight:1.75,color:"#4A3F4A",whiteSpace:"pre-wrap",wordBreak:"break-word",
        marginBottom: (record.tags.length>0||(record.images||[]).length>0)?10:0}}>
        {renderFormatted(txt, sq)}
        {isLong && !sq && <button onClick={()=>setExp(!exp)} style={{
          background:"none",border:"none",color:"#D4A5C9",cursor:"pointer",fontSize:12,padding:"0 4px",fontWeight:500
        }}>{exp?"收起":"展开"}</button>}
      </div>
      {record.images && record.images.length > 0 && (
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
          {record.images.map((img,i) => <img key={i} src={img} onClick={()=>onPreview(img)} style={{
            width:80,height:80,objectFit:"cover",borderRadius:10,border:"1px solid #F0E6DF",cursor:"pointer"
          }}/>)}
        </div>
      )}
      {record.files && record.files.length > 0 && (
        <div style={{display:"flex",flexDirection:"column",gap:4,marginBottom:10}}>
          {record.files.map((f,i) => <a key={i} href={f.url} target="_blank" rel="noopener noreferrer"
            style={{display:"flex",alignItems:"center",gap:8,padding:"7px 12px",
              background:"#F5EDE8",borderRadius:8,fontSize:12,color:"#5D4E60",
              textDecoration:"none",transition:"background 0.15s"}}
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
      } catch (e) { console.error("Load error:", e) }
      setLoading(false)
    })()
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
      if (filterTag && !r.tags.includes(filterTag)) return false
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
          <button onClick={()=>{setShowTagPanel(true);setView("list");setCalendarDate(null);setShowFavorites(false)}} style={{
            padding:"6px 12px",borderRadius:10,border:"none",fontSize:12,
            background:showTagPanel?"#5D4E60":"transparent",color:showTagPanel?"white":"#B39DAD",
            cursor:"pointer",fontWeight:500,display:"flex",alignItems:"center",gap:4,transition:"all 0.2s"
          }}><I.Tag/> 标签</button>
        </div>
      </div>

      {/* Input */}
      <div style={{padding:"12px 20px 0"}}>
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
      </div>

      {/* Tag Panel */}
      {showTagPanel && <div style={{padding:"12px 20px 0",animation:"slideIn 0.25s ease"}}>
        <div style={{background:"#FFFFFF",borderRadius:16,padding:14,border:"1px solid #F0EAE4"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <span style={{fontSize:12,color:"#B39DAD",fontWeight:600}}>按标签筛选</span>
            {filterTag && <button onClick={()=>setFilterTag(null)} style={{
              fontSize:11,color:"#D4A5C9",background:"none",border:"none",cursor:"pointer",textDecoration:"underline"
            }}>清除筛选</button>}
          </div>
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

      {/* Records */}
      <div style={{padding:"12px 20px 24px"}}>
        {(filterTag||calendarDate||searchQuery.trim()||showFavorites) && <div style={{
          fontSize:12,color:"#B39DAD",marginBottom:10,fontWeight:500
        }}>共 {displayRecords.length} 条记录</div>}
        <div style={{display:"flex",flexDirection:"column",gap:10}}>
          {loading ? (
            <div style={{textAlign:"center",padding:"48px 20px",color:"#D4A5C9",fontSize:13}}>
              加载中…
            </div>
          ) : displayRecords.length===0 ? (
            <div style={{textAlign:"center",padding:"48px 20px",color:"#C9B8BF",fontSize:13}}>
              {records.length===0 ? "还没有记录，写点什么吧 ✿" : "没有找到匹配的记录"}
            </div>
          ) : displayRecords.map((r,i) => (
            <div key={r.id} style={{animation:`slideIn 0.25s ease ${Math.min(i,10)*0.03}s both`}}>
              <RecordCard record={r} onPin={handlePin} onFavorite={handleFavorite} onDelete={handleDelete}
                onCopy={handleCopy} onEdit={handleEdit} onPreview={setPreviewImg} sq={searchQuery.trim()}/>
            </div>
          ))}
        </div>
      </div>

      <div className="app-bottom" style={{
        padding:"12px 20px 20px",textAlign:"center",fontSize:11,color:"#C9B8BF",fontWeight:500
      }}>共 {records.length} 条记录 · {allTags.length} 个标签 · {records.filter(r=>r.pinned).length} 置顶 · {records.filter(r=>r.favorited).length} 收藏
        <br/><button onClick={()=>signOut()} style={{fontSize:11,color:"#C9B8BF",background:"none",
          border:"none",cursor:"pointer",marginTop:4,textDecoration:"underline"}}>退出登录</button>
      </div>

      <Toast message={toast.msg} visible={toast.show}/>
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
