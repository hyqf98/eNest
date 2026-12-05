import { exposeWorkspaceBridge } from '@preload/workspace/bridge'

// 内置与外部 Workspace 共用就绪及导航协议，文件搜索仍由桥按表面区分。
exposeWorkspaceBridge()
