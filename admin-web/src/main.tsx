import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import Catalog from './Catalog'
import './style.css'

function Workspace() {
  const [loggedIn, setLoggedIn] = useState(false)
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')

  async function session(method: string, credentials?: {username: string, password: string}) {
    setBusy(true)
    try {
      const response = await fetch('/api/admin/session', {
        method, headers: {'Content-Type': 'application/json', 'X-Shop-Request': '1'},
        body: JSON.stringify(credentials)
      })
      if (!response.ok) {
        setMessage(response.status === 429 ? '尝试次数过多，请稍后再试' :
          response.status === 401 ? '用户名或密码错误' : '无法完成操作，请检查服务配置')
        return
      }
      const result = await response.json()
      setLoggedIn(result.authenticated)
      setMessage(result.configured ? '' : '商家账号尚未配置，请联系管理员')
    } catch {
      setMessage('服务连接中断，请刷新确认会话状态')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => { void session('GET') }, [])
  if (loggedIn) return <Catalog exit={() => session('DELETE')} expired={() => setLoggedIn(false)} error={message}/>
  return <main className="login"><strong>FIELD SUPPLY</strong>
    <h1>商家登录</h1>

      <form onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        void session('POST', {username: String(data.get('username')).trim(), password: String(data.get('password'))})
        form.querySelector<HTMLInputElement>('input[type=password]')!.value = ''
      }}>
        <label>用户名<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
          placeholder="请输入商家用户名" required maxLength={64}/></label>
        <label>密码<input placeholder="请输入密码" name="password" type="password" autoComplete="current-password"
          required maxLength={128}/></label>
        <button disabled={busy}>登录</button>
      </form>
    <p role="status">{message}</p>
  </main>
}

createRoot(document.getElementById('root')!).render(<Workspace />)
