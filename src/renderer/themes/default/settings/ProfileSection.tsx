// 账户入口呈现登录提供方、用户资料和退出状态，授权与账号数据留在宿主。
import { useCallback, useEffect, useRef, useState } from 'react'
import { shellApi } from '@renderer/services/shellApi'
import { useI18n } from '@renderer/hooks/useI18n'
import type { AccountState } from '@shared/types/account'
import { notify } from '@renderer/features/notification/notifyService'
import enestMark from '@renderer/assets/enest-mark.png'
import { GithubSyncSection } from './GithubSyncSection'
import './account.css'

function ProviderIcon({ id }: { id: string }) {
  return id === 'github' ? <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M12 .8a11.4 11.4 0 0 0-3.6 22.2c.6.1.8-.2.8-.5v-2c-3.2.7-3.9-1.4-3.9-1.4-.5-1.3-1.3-1.6-1.3-1.6-1.1-.7.1-.7.1-.7 1.1.1 1.7 1.2 1.7 1.2 1 1.7 2.6 1.2 3.3.9.1-.7.4-1.2.7-1.5-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.1 1.2a10.7 10.7 0 0 1 5.7 0c2.2-1.5 3.1-1.2 3.1-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.1v3.1c0 .3.2.7.8.5A11.4 11.4 0 0 0 12 .8Z" /></svg> : <span aria-hidden="true">↗</span>
}

/** Provider configuration lives in the host. This page only selects and observes login. */
export function ProfileSection() {
  const { t, locale } = useI18n()
  const [account, setAccount] = useState<AccountState | null>(null)
  const [operation, setOperation] = useState<'logout' | 'cancel' | `login:${string}` | null>(null)
  const busy = operation !== null
  const [readError, setReadError] = useState<string | null>(null)
  const [loginError, setLoginError] = useState<string | null>(null)
  const mounted = useRef(false)
  const refreshId = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++refreshId.current
    if (mounted.current) setReadError(null)
    try {
      const state = await shellApi.getAccountState()
      if (mounted.current && request === refreshId.current) setAccount(state)
    } catch (error) {
      if (mounted.current && request === refreshId.current) setReadError(error instanceof Error ? error.message : 'Failed to load account')
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const off = shellApi.onEvent?.(payload => {
      if (payload.type === 'profile-changed' || payload.type === 'account-login-status') {
        if (payload.type === 'account-login-status' && payload.phase === 'error') setLoginError(payload.message || t('settings.profile.loginFailed'))
        else if (payload.type === 'profile-changed' && payload.profile) setLoginError(null)
        void refresh()
      }
    })
    return () => { mounted.current = false; refreshId.current++; off?.() }
  }, [refresh, t])

  const run = async (name: NonNullable<typeof operation>, action: () => Promise<unknown>) => {
    if (busy) return
    setOperation(name)
    setLoginError(null)
    try { await action(); await refresh() }
    catch (error) { if (mounted.current) setLoginError(error instanceof Error ? error.message : t('settings.profile.loginFailed')) }
    finally { if (mounted.current) setOperation(null) }
  }
  if (!account) return <section className="account-page" aria-label={t('settings.profile.title')}>
    {readError
      ? <div className="account-error" role="alert">{readError} <button type="button" onClick={() => void refresh()}>{t('settings.profile.retry')}</button></div>
      : <div className="pk-loading-state" role="status">{t('settings.profile.loading')}</div>}
  </section>
  const { user, session, pendingProviderId } = account
  const pending = Boolean(pendingProviderId)
  const providerName = account.providers.find(p => p.id === (account.providerId || pendingProviderId))?.name || 'GitHub'
  const unavailable = !account.providers.some(p => p.available)

  return <section className={`account-page${user ? ' is-connected' : ''}`} aria-label={t('settings.profile.title')}>
    <div className="account-card">
      <div className="account-brand"><img src={enestMark} alt="" draggable={false} /><span>eNest</span></div>
      {user ? <>
        <div className="account-avatar">{user.avatarDataUrl ? <img src={user.avatarDataUrl} alt="" /> : <span>{(user.name || user.login).slice(0, 1).toUpperCase()}</span>}</div>
        <h2>{user.name || user.login}</h2>
        <p className="account-description">@{user.login}</p>
        <div className="account-connected"><span />{t('settings.profile.connectedWith').replace('{provider}', providerName)}</div>
        <dl className="account-details"><div><dt>{t('settings.profile.connectedAt')}</dt><dd>{new Date(user.connectedAt).toLocaleDateString(locale)}</dd></div></dl>
        <button className="account-secondary" type="button" disabled={busy} aria-busy={operation === 'logout'} onClick={() => void run('logout', () => shellApi.logoutAccount(account.providerId || 'github'))}>
          {operation === 'logout' && <span className="enest-runner" aria-hidden="true" />}
          {t('settings.profile.logout')}
        </button>
      </> : <>
        <h2>{pending ? t('settings.profile.waitingTitle') : t('settings.profile.welcome')}</h2>
        {pending && <p className="account-description">{t('settings.profile.webHint')}</p>}
        {pendingProviderId ? <div className="account-pending">
          <span className="pk-loading-state is-compact" role="status">{t('settings.profile.waiting')}</span>
          {session?.mode === 'device' && <div className="account-device"><p>{t(session.copied ? 'settings.profile.deviceCopiedHint' : 'settings.profile.deviceHint')}</p><button type="button" onClick={() => void shellApi.copyGithubDeviceCode().then(() => notify.success(t('settings.profile.codeCopied'))).catch(() => setLoginError(t('settings.profile.copyFailed')))} title={t('settings.profile.copyCode')}><code>{session.userCode}</code><span>{t('settings.profile.copyCode')}</span></button></div>}
          <div className="account-pending-actions">{session && <a href={session.verificationUri} target="_blank" rel="noreferrer">{t('settings.profile.openAuthPage')}</a>}<button type="button" disabled={busy} onClick={() => void run('cancel', () => shellApi.cancelAccountLogin(pendingProviderId))}>{t('settings.profile.cancel')}</button></div>
        </div> : <div className="account-providers">
          {account.providers.map(provider => {
            const starting = operation === `login:${provider.id}`
            return <button className="account-provider" type="button" key={provider.id} disabled={busy} aria-busy={starting} onClick={() => void run(`login:${provider.id}`, async () => {
              const result = await shellApi.loginAccount(provider.id)
              if (!result.ok) throw new Error(result.error)
            })}>
              <ProviderIcon id={provider.id} />
              <span>{starting ? t('settings.profile.starting') : t('settings.profile.continueWith').replace('{provider}', provider.name)}</span>
              {starting ? <span className="enest-runner" aria-hidden="true" /> : <span aria-hidden="true">↗</span>}
            </button>
          })}
          {unavailable ? <p className="account-availability">{t('settings.profile.unavailable')}</p> : account.providers.some(provider => provider.deviceFlow) && <p className="account-availability">{t('settings.profile.clipboardNote')}</p>}
        </div>}
      </>}
      {user && account.credentialNotice === 'session-only' && <p className="account-storage-note" role="status">{t('settings.profile.sessionOnly')}</p>}
      {!user && !pending && account.credentialNotice === 'reauth-required' && <p className="account-storage-note" role="status">{t('settings.profile.reauthorizeStorage')}</p>}
      {(readError || loginError) && <div className="account-error" role="alert">{readError || loginError}</div>}
      {!user && <div className="account-footer"><span aria-hidden="true">↗</span>{t('settings.profile.browserNote')}</div>}
    </div>
    {user ? <GithubSyncSection key={user.githubId ?? user.login} accountId={user.githubId} login={user.login} />
      : <p className="account-local-note">{t('settings.profile.localNote')}</p>}
  </section>
}
