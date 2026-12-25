import type { DropletApi, DropletActivityInput, DropletActivityPatch, DropletActivityResult, DropletNotifyInput } from '@shared/types/droplet'
import { call } from './rpc'

/** 把插件的消息与活动交给宿主的水滴屏；开关、配额与归属由主进程校验。 */
export const dropletApi: DropletApi = {
  notify: (input: DropletNotifyInput) => call<string>('droplet.notify', [input]),
  startActivity: (input: DropletActivityInput) => call<string>('droplet.startActivity', [input]),
  updateActivity: (id: string, patch: DropletActivityPatch) => call<boolean>('droplet.updateActivity', [id, patch]),
  endActivity: (id: string, result?: DropletActivityResult) => call<boolean>('droplet.endActivity', [id, result])
}
