import { exposeBackgroundBridge } from '@preload/background/bridge'

// 后台沙箱只装配事件桥，不加载前台插件桥。
exposeBackgroundBridge()
