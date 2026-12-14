import type { Account } from '../services/accountApi'

const icons = {
  Students: 'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a3.5 3.5 0 0 1 0 7M18 14q4 1 4 6',
  'Issue certificate': 'M13 21H5V3h10l4 4v5M14 3v5h5M9 12h4M9 16h2M18 14v8M14 18h8',
  'Issued certificates': 'M12 19H3V4h18v8M7 8h9M7 12h4M21 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0M16 18v4l2-1 2 1v-4',
  Jobs: 'M8 5h13M8 12h13M8 19h13M2 5l1 1 2-2M2 12l1 1 2-2M2 19l1 1 2-2',
  Explorer: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M8 4.5l9 5',
  Analytics: 'M3 3v18h18M8 16v-4m5 4V5m5 11V9',
  Partners: 'M9 15l6-6M7 12l-2 2a4 4 0 0 0 6 6l3-3M17 12l2-2a4 4 0 0 0-6-6l-3 3',
  Staff: 'M12 2l9 4v5q0 7-9 11-9-4-9-11V6zM8 12l3 3 5-6',
  Universities: 'M2 9l10-6 10 6H2m3 3v6m5-6v6m4-6v6m5-6v6M2 21h20',
}
export type Section = keyof typeof icons
const groups: { label: string; items: Section[] }[] = [
  { label: 'Records', items: ['Students', 'Issue certificate', 'Issued certificates'] },
  { label: 'Monitoring', items: ['Jobs', 'Explorer', 'Analytics'] },
  { label: 'Administration', items: ['Partners', 'Staff', 'Universities'] },
]
const roles = { ADMIN: 'University administrator', SUPPORT: 'Support officer', SYSTEM: 'System administrator',
  REGISTRAR: 'Registrar', AUDITOR: 'Auditor', STUDENT: 'Student' }

export default function StaffNavigation({ account, sections, current, change }: {
  account: Account; sections: Section[]; current: Section; change: (section: Section) => void
}) {
  const region = account.institutionCountryCode && new Intl.DisplayNames(['en'], { type: 'region' }).of(account.institutionCountryCode)
  return <nav className="staff-nav" aria-label="Staff workspace">
    <h1>Staff workspace</h1>
    <strong>{account.institution}</strong>
    <span>{[roles[account.role], region].filter(Boolean).join(' · ')}</span>
    {groups.map(group => {
      const items = group.items.filter(item => sections.includes(item))
      return !!items.length && <div className="staff-group" key={group.label}>
        <h2>{group.label}</h2>
        {items.map(item => <button key={item} type="button" aria-pressed={current === item} onClick={() => change(item)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d={icons[item]} />
          </svg>{item}
        </button>)}
      </div>
    })}
    {sections.length > 1 && <label className="field staff-switch"><span className="visually-hidden">Workspace section</span>
      <select value={current} onChange={e => change(e.target.value as Section)}>
        {sections.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>}
  </nav>
}
