import { useEffect, useRef, type ReactNode } from 'react'

export default function StaffDialog({ title, close, children, busy }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className="staff-dialog" ref={ref} aria-label={title}
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <div className="dialog-title"><h3>{title}</h3>
      <button type="button" aria-label="Close" disabled={busy} onClick={close}>×</button>
    </div>
    {children}
  </dialog>
}
