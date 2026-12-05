/** 将 Quick 提供方私有状态接到宿主数据库；字段含义与保留策略由各主题自己决定。 */
import { kvStore, runInTransaction } from '@main/db/sqliteService'
import { QuickProviderStateStore } from './quickProviderState'

export const quickProviderStates = new QuickProviderStateStore({
  get: key => kvStore.kvGet(key),
  set: (key, value) => kvStore.kvSet(key, value),
  deletePrefix: prefix => {
    const db = kvStore.getDatabase()
    if (!db) throw new Error('Quick state storage unavailable')
    const keys = kvStore.kvKeys(prefix).filter(key => key.startsWith(prefix))
    runInTransaction(db, () => { for (const key of keys) kvStore.kvDelete(key) })
  }
})
