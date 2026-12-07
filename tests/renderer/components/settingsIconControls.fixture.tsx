/** 设置页图标控件的浏览器夹具：真实组件、真实样式，不依赖壳的 store 与宿主桥。 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@renderer/styles/app.css'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ExpandSearch } from '@renderer/components/ui/ExpandSearch'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@renderer/components/ui/DropdownMenu'
import { PlusIcon, FolderOpenIcon } from '@renderer/components/icons'

function Fixture() {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState('')
  return (
    // 顶部留出标签栏与页头的位置：贴近设置页里的真实落点，弹层不会因为贴着视口顶端而被翻到视口外。
    <main style={{ padding: '120px 24px 24px' }}>
      <div className="row" data-case="menu">
        <span>插件快捷键</span>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton id="add" label="选择要新增快捷键的插件" icon={<PlusIcon />} />
          </DropdownMenuTrigger>
          <DropdownMenuContent id="menu" align="end">
            <DropdownMenuItem onSelect={() => setPicked('屏幕助手')}>屏幕助手</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPicked('图床管理')}>图床管理</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <output id="picked">{picked}</output>
      </div>
      <div className="row" data-case="disabled">
        <span>禁用的图标按钮</span>
        <IconButton id="disabled-btn" label="所有插件都已设置快捷键" icon={<FolderOpenIcon />} disabled />
      </div>
      <div className="row" data-case="search" style={{ justifyContent: 'flex-end' }}>
        <ExpandSearch value={query} onChange={setQuery} width={200} label="搜索插件或快捷键…" clearLabel="清空搜索" />
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
