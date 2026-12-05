// 状态客户端只使用主题包可用的私有状态接口和 CAS 版本；缺失桥接时不改写宿主设置。
import type { QuickProviderStateRequest } from '@shared/types/quickTheme'
import { shellApi } from '@renderer/services/shellApi'
import type { DefaultQuickStateClient } from '@renderer/themes/default/quick/usageState'

export function providerState(request: QuickProviderStateRequest) {
  if (!shellApi.quickProviderState) return Promise.reject(new Error('Native Quick private state is unavailable'))
  return shellApi.quickProviderState(request)
}

export function createDefaultQuickStateClient(): DefaultQuickStateClient {
  return {
    read: async () => {
      const result = await providerState({ providerKey: null, operation: 'read' })
      if ('keys' in result) throw new Error('Invalid Quick state response')
      return result
    },
    write: async (expectedRevision, value) => {
      const result = await providerState({ providerKey: null, operation: 'write', expectedRevision, value })
      if ('keys' in result) throw new Error('Invalid Quick state response')
      return result
    },
    encodeIdentities: async identities => {
      const result = await providerState({ providerKey: null, operation: 'keys', identities })
      if (!('keys' in result) || result.keys.length !== identities.length) throw new Error('Invalid Quick identity response')
      return result.keys
    }
  }
}
