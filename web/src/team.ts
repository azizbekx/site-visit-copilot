// Demo field team. Each visit is assigned a stable visitor from its id, so the
// same home always shows the same person who went on site.
export interface Visitor { name: string; role: string; photo: string; initials: string }

const TEAM: Omit<Visitor, 'initials'>[] = [
  { name: 'Lukas Becker', role: 'Field technician', photo: 'https://randomuser.me/api/portraits/men/32.jpg' },
  { name: 'Anna Schmidt', role: 'Energy consultant', photo: 'https://randomuser.me/api/portraits/women/44.jpg' },
  { name: 'Jonas Weber', role: 'Field technician', photo: 'https://randomuser.me/api/portraits/men/75.jpg' },
  { name: 'Mia Hoffmann', role: 'Site surveyor', photo: 'https://randomuser.me/api/portraits/women/68.jpg' },
  { name: 'Felix Wagner', role: 'Electrician', photo: 'https://randomuser.me/api/portraits/men/52.jpg' },
  { name: 'Lena Fischer', role: 'Energy consultant', photo: 'https://randomuser.me/api/portraits/women/21.jpg' },
]

export function visitorFor(visitId: string): Visitor {
  let h = 0
  for (const ch of visitId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const m = TEAM[h % TEAM.length]
  return { ...m, initials: m.name.split(' ').map((p) => p[0]).join('') }
}
