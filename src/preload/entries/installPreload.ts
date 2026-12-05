import { exposeInstallSurfaceBridge } from '@preload/install/surface'

// 安装浮层是独立沙箱入口，不加载主壳的安装与更新管理接口。
exposeInstallSurfaceBridge()
