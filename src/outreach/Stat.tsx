/** Number tile used on the campaign page and the dashboard. */
export function Stat({ label, value, tone = '', hint }: { label: string; value: number | string; tone?: string; hint?: string }) {
  return (
    <div className={`camp-stat ${tone}`} title={hint}>
      <div className="camp-stat-value">{value}</div>
      <div className="muted small">{label}</div>
    </div>
  )
}
