import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabase = createClient(supabaseUrl, supabaseKey)

// ========== Auth ==========

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data
}

export async function signOut() {
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export function onAuthChange(callback) {
  return supabase.auth.onAuthStateChange((_event, session) => {
    callback(session)
  })
}

export async function getSession() {
  const { data } = await supabase.auth.getSession()
  return data.session
}

// 调用自家后端接口（比如 /api/chat）时带上登录凭证，后端靠它确认是本人
export async function getAccessToken() {
  const session = await getSession()
  return session?.access_token || ''
}

// ========== Records ==========

export async function fetchRecords() {
  const { data, error } = await supabase
    .from('records')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return data || []
}

export async function createRecord({ content, tags, images, pinned, notes, files }) {
  const { data, error } = await supabase
    .from('records')
    .insert([{ content, tags, images, pinned: pinned || false, notes: notes || '', files: files || [] }])
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateRecord(id, updates) {
  const { data, error } = await supabase
    .from('records')
    .update(updates)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteRecord(id) {
  const { error } = await supabase
    .from('records')
    .delete()
    .eq('id', id)
  if (error) throw error
}

// ========== Custom Tags ==========

async function fetchTagNames() {
  const { data, error } = await supabase
    .from('custom_tags')
    .select('name')
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data || []).map(t => t.name)
}

// 读取所有标签（带颜色和分组）。
// 如果数据库还没加 color / group_name 两个字段，就退回只读名字，metaReady = false。
export async function fetchCustomTags() {
  const full = await supabase
    .from('custom_tags')
    .select('name, color, group_name')
    .order('created_at', { ascending: true })
  if (!full.error) {
    return { tags: full.data || [], metaReady: true }
  }
  const names = await fetchTagNames()
  return { tags: names.map(name => ({ name, color: null, group_name: null })), metaReady: false }
}

// meta: { color, group_name }，数据库还没加字段时传空对象
export async function addCustomTag(name, meta = {}) {
  const { error } = await supabase
    .from('custom_tags')
    .insert([{ name, ...meta }])
  if (error) throw error
}

// 改某个标签的颜色或分组
export async function updateTagMeta(name, patch) {
  const { error } = await supabase
    .from('custom_tags')
    .update(patch)
    .eq('name', name)
  if (error) throw error
}

// 给整个分组改名（这个分组下所有标签一起改）
export async function renameTagGroup(oldName, newName) {
  const { error } = await supabase
    .from('custom_tags')
    .update({ group_name: newName })
    .eq('group_name', oldName)
  if (error) throw error
}

export async function deleteCustomTag(name) {
  const { error } = await supabase
    .from('custom_tags')
    .delete()
    .eq('name', name)
  if (error) throw error
}

export async function renameCustomTag(oldName, newName) {
  const { error } = await supabase
    .from('custom_tags')
    .update({ name: newName })
    .eq('name', oldName)
  if (error) throw error
}

// 只在第一次使用（标签表完全为空）时塞入默认标签。
// 之前每次打开都会补回缺的默认标签，导致删掉的默认标签刷新后又冒出来。
export async function seedDefaultTags(defaults) {
  const existing = await fetchTagNames()
  if (existing.length > 0) return existing
  const { error } = await supabase
    .from('custom_tags')
    .insert(defaults.map(name => ({ name })))
  if (error) throw error
  return defaults
}

// ========== Image Upload ==========

export async function uploadImage(file) {
  const ext = file.name.split('.').pop()
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const filePath = `uploads/${fileName}`

  const { error } = await supabase.storage
    .from('clipboard-images')
    .upload(filePath, file)
  if (error) throw error

  const { data } = supabase.storage
    .from('clipboard-images')
    .getPublicUrl(filePath)

  return data.publicUrl
}

// 从云端存储里删掉一个图片或文件（传它的公开链接）。
// 删不掉也不报错：记录本身已经处理好了，残留文件不影响使用。
export async function deleteStoredFile(url) {
  const path = decodeURIComponent((url || '').split('/clipboard-images/')[1] || '')
  if (!path) return
  try {
    const { error } = await supabase.storage.from('clipboard-images').remove([path])
    if (error) console.warn('Storage delete failed:', error.message)
  } catch (e) {
    console.warn('Storage delete failed:', e)
  }
}

export async function deleteStoredFiles(urls) {
  await Promise.all((urls || []).filter(Boolean).map(deleteStoredFile))
}

// ========== File Upload ==========

export async function uploadFile(file) {
  const ext = file.name.split('.').pop()
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const fileName = `${Date.now()}-${safeName}`
  const filePath = `files/${fileName}`

  const { error } = await supabase.storage
    .from('clipboard-images')
    .upload(filePath, file)
  if (error) throw error

  const { data } = supabase.storage
    .from('clipboard-images')
    .getPublicUrl(filePath)

  return {
    name: file.name,
    url: data.publicUrl,
    type: ext.toLowerCase(),
    size: file.size
  }
}
