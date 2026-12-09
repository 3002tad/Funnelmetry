export const VIETNAM_OFFSET_MINUTES = 7 * 60
export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh'
const vietnamOffsetMs = VIETNAM_OFFSET_MINUTES * 60000

export function vietnamCalendar(value: string | number | Date = Date.now()) {
  return new Date(new Date(value).getTime() + vietnamOffsetMs).toISOString()
}

const vietnamDateTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: VIETNAM_TIME_ZONE,
})

export function formatVietnamTime(value: string | number | null | undefined, fallback = 'Chưa ghi nhận') {
  if (value == null || value === '') return fallback
  const time = new Date(value)
  return Number.isFinite(time.getTime()) ? `${vietnamDateTime.format(time)} UTC+7` : fallback
}

/** UI ranges are inclusive calendar dates; HTTP windows are [from, to). */
export function defaultDateRange(now = new Date()) {
  return `${vietnamCalendar(now.getTime() - 29 * 86400000).slice(0, 10)}/${vietnamCalendar(now).slice(0, 10)}`
}
export function dateWindow(range: string, offsetMinutes = VIETNAM_OFFSET_MINUTES) {
  if (/^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/.test(range)) {
    const [a, b] = range.split('/')
    const from = new Date(`${a}T00:00:00Z`), last = new Date(`${b}T00:00:00Z`)
    if (!Number.isFinite(+from) || !Number.isFinite(+last) || from.toISOString().slice(0,10)!==a || last.toISOString().slice(0,10)!==b || from > last) throw Error('Khoảng ngày không hợp lệ')
    const offset = offsetMinutes * 60000
    return { from: new Date(+from - offset).toISOString(), to: new Date(+last + 86400000 - offset).toISOString() }
  }
  const to = new Date(), days = range === 'Last 7 days' ? 7 : range === 'Last 90 days' ? 90 : 30
  return { from: new Date(+to - days * 86400000).toISOString(), to: to.toISOString() }
}
