import CountUp from '../bits/CountUp.jsx';

export const fmt = (v, d = 0) => (v === null || v === undefined || !isFinite(v) ? '—' : Number(v).toFixed(d));

/** Animated metric tile: React Bits CountUp replays whenever `stamp` changes (new result). */
export function Stat({label, value, unit = '', decimals = 0, sub, stamp = 0, tone}) {
  const ok = value !== null && value !== undefined && isFinite(value);
  return (
    <div className={`metric ${tone || ''}`}>
      <span className="metric-label">{label}</span>
      <strong>
        {!ok ? '—' : value >= 0
          ? <CountUp key={`${stamp}-${label}`} to={+Number(value).toFixed(decimals)} decimals={decimals} duration={1.1} trigger="load" />
          : fmt(value, decimals)}
        {ok && unit && <small>{unit}</small>}
      </strong>
      {sub && <span className="metric-sub">{sub}</span>}
    </div>
  );
}

/** Horizontal bar that grows in (CSS keyframes) each time `stamp` changes. */
export function Bar({label, value, max = 1, text, side, stamp = 0}) {
  const w = Math.max(0, Math.min(1, (value || 0) / max));
  return (
    <div className="bar-row">
      <span className="bar-label">{label}</span>
      <span className="bar-track"><i key={stamp} className={`bar-fill ${side ? side.toLowerCase() : ''}`} style={{'--w': w}} /></span>
      <span className="bar-value">{text}</span>
    </div>
  );
}

/** Joint angle on a 0–180° rail with this session's range of motion shaded. */
export function Gauge({name, value, rom, side}) {
  const pct = v => `${Math.max(0, Math.min(180, v)) / 180 * 100}%`;
  return (
    <div className="gauge">
      <span className="gauge-name">{name.replace('_', ' ')}</span>
      <span className="gauge-rail">
        {rom && <i className="gauge-rom" style={{left: pct(rom[0]), width: `calc(${pct(rom[1])} - ${pct(rom[0])})`}} />}
        {value !== null && <i className={`gauge-dot ${side.toLowerCase()}`} style={{left: pct(value)}} />}
      </span>
      <span className="gauge-value">{fmt(value)}°{rom && <small> {fmt(rom[1] - rom[0])}° ROM</small>}</span>
    </div>
  );
}
