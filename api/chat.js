// 只有登录了剪贴板仓库的人才能用这个接口，免得别人拿网址白嫖 AI 额度。
// 前端会带上登录凭证（Authorization: Bearer xxx），这里拿去问 Supabase「这是不是有效的登录」。
async function isLoggedIn(req) {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  const auth = req.headers.authorization || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  if (!supabaseUrl || !anonKey || !token) return false
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
    })
    return r.ok
  } catch {
    return false
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  if (!(await isLoggedIn(req))) {
    return res.status(401).json({ error: '登录已失效，请重新登录后再试' })
  }

  const { messages } = req.body || {}
  if (!messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages is required' })
  }

  const apiUrl = process.env.AI_API_URL || 'https://yunwu.ai/v1'
  const apiKey = process.env.AI_API_KEY
  const model = process.env.AI_MODEL || 'claude-opus-4-5-20251101'

  if (!apiKey) {
    return res.status(500).json({ error: 'AI_API_KEY not configured' })
  }

  try {
    const response = await fetch(`${apiUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: 4096
      })
    })

    if (!response.ok) {
      const err = await response.text()
      return res.status(response.status).json({ error: `API error: ${err}` })
    }

    const data = await response.json()
    const reply = data.choices?.[0]?.message?.content || '没有收到回复'
    return res.status(200).json({ reply })
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
}
