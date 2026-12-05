/* 主进程通过 Vite 将本地页面资源按原文嵌入构建产物，不在运行时打开源文件。 */
declare module '*?raw' {
  const source: string
  export default source
}
