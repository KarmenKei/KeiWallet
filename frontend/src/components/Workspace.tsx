import type { ReactNode } from 'react'

export default function Workspace({ title, description, sidebar, toolbar, children }: {
  title: string
  description: string
  sidebar?: ReactNode
  toolbar?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="wrapper workspace-section" aria-labelledby="workspace-title">
      <div className="site-width workspace-layout">
        <div className="workspace-intro">
          <h1 id="workspace-title">{title}</h1>
          <p>{description}</p>
          {sidebar}
        </div>
        <div className="workspace-frame">
          {toolbar && <div className="workspace-toolbar">{toolbar}</div>}
          <div className="workspace-panel">{children}</div>
        </div>
      </div>
    </section>
  )
}
