/**
 * Cálculo do vencimento oficial do DAS-MEI: dia 20 do mês subsequente,
 * prorrogado para o próximo dia útil quando cai em fim de semana ou feriado nacional.
 */

const MONTHS = [
    'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
]

const FIXED_HOLIDAYS = new Set([
    '01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'
])

const pad = (n) => String(n).padStart(2, '0')
const toKey = ({ month, day }) => `${pad(month)}-${pad(day)}`
const daysBetween = (a, b) => Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86400000)

function addDays({ year, month, day }, offset) {
    const d = new Date(Date.UTC(year, month - 1, day + offset))
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

function easterSunday(year) {
    const a = year % 19
    const b = Math.floor(year / 100)
    const c = year % 100
    const d = Math.floor(b / 4)
    const e = b % 4
    const f = Math.floor((b + 8) / 25)
    const g = Math.floor((b - f + 1) / 3)
    const h = (19 * a + b - d - g + 15) % 30
    const i = Math.floor(c / 4)
    const k = c % 4
    const l = (32 + 2 * e + 2 * i - h - k) % 7
    const m = Math.floor((a + 11 * h + 22 * l) / 451)
    const month = Math.floor((h + l - 7 * m + 114) / 31)
    const day = ((h + l - 7 * m + 114) % 31) + 1
    return { year, month, day }
}

function mobileHolidayKeys(year) {
    const easter = easterSunday(year)
    return new Set([
        toKey(addDays(easter, -48)),
        toKey(addDays(easter, -47)),
        toKey(addDays(easter, -2)),
        toKey(addDays(easter, 60)),
    ])
}

export function isNonBusinessDayBR(date) {
    const dow = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
    if (dow === 0 || dow === 6) return true
    const key = toKey(date)
    return FIXED_HOLIDAYS.has(key) || mobileHolidayKeys(date.year).has(key)
}

export function dasDueDate(year, month) {
    let date = { year, month, day: 20 }
    while (isNonBusinessDayBR(date)) {
        date = addDays(date, 1)
    }
    return date
}

export function nextDasDueInfo(today) {
    let { year, month } = today
    let due = dasDueDate(year, month)
    if (daysBetween(today, due) < 0) {
        month += 1
        if (month > 12) { month = 1; year += 1 }
        due = dasDueDate(year, month)
    }
    const refMonth = month === 1 ? 12 : month - 1
    return {
        due,
        dateBR: `${pad(due.day)}/${pad(due.month)}/${due.year}`,
        referenceMonth: MONTHS[refMonth - 1],
    }
}
