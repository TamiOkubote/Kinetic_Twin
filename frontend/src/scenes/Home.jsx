import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import SplitText from '../bits/SplitText.jsx';
import DecryptedText from '../bits/DecryptedText.jsx';
import CountUp from '../bits/CountUp.jsx';
import SpotlightCard from '../bits/SpotlightCard.jsx';
import { CARD_STYLE, MagnetButton } from '../components/ui.jsx';
import { drawHero } from '../engine/render.js';
import { useCanvasLoop } from '../engine/store.js';
import { pointer } from '../pointer.js';

const STATS = [[2, 'hands'], [21, 'landmarks each'], [30, 'frame bone lock'], [100, 'ms ghost']];

export default function Home({go, scenes}) {
  const intro = useRef({v: 0});
  const ref = useCanvasLoop((canvas, t) => {
    const w = Math.min(1600, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 1.5))), h = Math.round(w * canvas.clientHeight / Math.max(1, canvas.clientWidth));
    if (w && h && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
    drawHero(canvas, t, pointer.smooth, intro.current.v);
  });
  useEffect(() => {
    const tween = gsap.to(intro.current, {v: 1, duration: 1.8, ease: 'expo.out', delay: .2});
    return () => tween.kill();
  }, []);
  return (
    <div className="scene home">
      <section className="hero reveal" aria-label="White halftone hands">
        <canvas id="hero" ref={ref} aria-hidden="true" />
        <span className="hero-tag"><DecryptedText text="Local motion lab / 02 — two hands" animateOn="view" sequential speed={22} /></span>
        <div className="hero-copy">
          <SplitText text="Twin" tag="h1" textAlign="left" trigger="load" effect="rise" delay={90} duration={1.2} />
          <div className="hero-side">
            <p>Two hands · 21 landmarks each<br /><span>Opening hologram is synthetic — move your pointer to tilt it</span></p>
            <MagnetButton onClick={() => go('live')}>Enter the lab →</MagnetButton>
          </div>
        </div>
      </section>
      <div className="stats reveal">
        {STATS.map(([n, label]) => (
          <div className="stat" key={label}><strong><CountUp to={n} duration={1.6} trigger="load" /></strong><span>{label}</span></div>
        ))}
      </div>
      <div className="scene-cards">
        {scenes.slice(1).map((s, i) => (
          <SpotlightCard key={s.id} className="scene-card reveal" spotlightColor="#e9eefb" intensity={.14} spotlightSize={260} borderGlow={.6} style={CARD_STYLE}>
            <button className="card-hit" onClick={() => go(s.id)} aria-label={`Open ${s.title}`}>
              <span className="card-num">{String(i + 2).padStart(2, '0')}</span>
              <span className="card-title">{s.title}</span>
              <span className="card-blurb">{s.blurb}</span>
              <span className="card-arrow">→</span>
            </button>
          </SpotlightCard>
        ))}
      </div>
    </div>
  );
}
