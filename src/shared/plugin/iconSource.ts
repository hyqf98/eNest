/** 检查已发布图标的格式与长度；这不是 SVG 内容净化，也不接受路径。 */
export function isPublishedIconDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1_048_576 &&
    /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml|x-icon);base64,[a-z0-9+/=]+$/i.test(value)
}
