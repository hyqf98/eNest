// 约定名称 Worker 的轻量文本、索引差量与结果位置协议，不携带启动句柄和图标。
import type { QuickCommandKind } from '@shared/types/quick'

/** Theme-private index keys carry no native paths, images or launch payloads. */
export interface QuickNameRow { key: string; kind: QuickCommandKind | 'market'; title: string; names: string[]; prefix?: boolean }
export interface QuickNameHit { index: number; prefix?: boolean }
export interface QuickNameSearchRequest {
  id: number
  index?: { upsert: QuickNameRow[]; remove: string[]; order?: string[] }
  query: string
  filter: QuickCommandKind | 'market' | null
  preferred: number[]
}
export interface QuickNameSearchResponse { id: number; hits: QuickNameHit[] }
