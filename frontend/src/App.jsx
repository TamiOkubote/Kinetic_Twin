import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import Lenis from 'lenis';
import ClickSpark from './bits/ClickSpark.jsx';
import VantaNet from './components/VantaNet.jsx';
import { SCENES } from './scenes/index.js';
import { cancelTrial, useEngine } from './engine/store.js';
import { pointer } from './pointer.js';

const sceneFromHash = () => Math.max(0, SCENES.findIndex(s => `#/${s.id}` === location.hash));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function App() {
  const s = useEngine();
  const [index, setIndex] = useState(sceneFromHash);
  const [shown, setShown] = useState(index);
  const busy = useRef(false);
  const [settled, setSettled] = useState(0);
  const wipe = useRef(null), stage = useRef(null), content = useRef(null), lenis = useRef(null), grid = useRef(null), nav = useRef(null);

  const go = useCallback(id => {
    const i = typeof id === 'number' ? id : SCENES.findIndex(sc => sc.id === id);
    if (i < 0) return;
    if (location.hash !== `#/${SCENES[i].id}`) history.pushState(null, '', `#/${SCENES[i].id}`);
    setIndex(i);
  }, []);

  // Blueprint wipe: a grid panel sweeps over the stage, the scene swaps underneath, then it sweeps away.
  useEffect(() => {
    if (index === shown) return;
    if (busy.current) return;  // re-checked when the running transition settles
    busy.current = true;
    // Cancel before the wipe covers the Reflex target, otherwise it reads as "not on screen".
    if (SCENES[shown].id === 'reflex') cancelTrial();
    const forward = index > shown, el = wipe.current;
    el.querySelector('.wipe-num').textContent = String(index + 1).padStart(2, '0');
    el.querySelector('.wipe-title').textContent = SCENES[index].title;
    if (reduced()) { setShown(index); busy.current = false; return; }
    gsap.timeline({onComplete: () => { busy.current = false; setSettled(n => n + 1); }})
      .set(el, {display: 'flex', xPercent: forward ? 100 : -100})
      .to(content.current, {opacity: 0, y: -24, scale: .985, duration: .35, ease: 'power2.in'}, 0)
      .to(el, {xPercent: 0, duration: .55, ease: 'expo.inOut'}, 0)
      .fromTo(el.querySelectorAll('.wipe-num, .wipe-title, .wipe-rule'), {y: 40, opacity: 0}, {y: 0, opacity: 1, stagger: .06, duration: .4, ease: 'power3.out'}, .25)
      .add(() => setShown(index))
      .to(el, {xPercent: forward ? -100 : 100, duration: .6, ease: 'expo.inOut'}, '+=.18')
      .set(el, {display: 'none'});
  }, [index, shown, settled]);

  // Scene entrance: stagger every `.reveal` block in.
  useLayoutEffect(() => {
    lenis.current?.scrollTo(0, {immediate: true});
    const root = content.current;
    gsap.set(root, {opacity: 1, y: 0, scale: 1});
    if (reduced()) return;
    const ctx = gsap.context(() => {
      gsap.from('.reveal', {y: 46, opacity: 0, rotateX: -8, transformOrigin: '50% 0', duration: .9, stagger: .08, ease: 'expo.out', delay: shown === index ? .55 : .1, clearProps: 'transform,opacity'});
    }, root);
    return () => ctx.revert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  useEffect(() => {
    const onPop = () => setIndex(sceneFromHash());
    const onKey = e => {
      if (e.target.closest('input, textarea, select')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') setIndex(i => { const n = Math.min(SCENES.length - 1, i + 1); if (n !== i) history.pushState(null, '', `#/${SCENES[n].id}`); return n; });
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') setIndex(i => { const n = Math.max(0, i - 1); if (n !== i) history.pushState(null, '', `#/${SCENES[n].id}`); return n; });
      else if (/^[1-5]$/.test(e.key)) go(+e.key - 1);
    };
    addEventListener('popstate', onPop);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('popstate', onPop); removeEventListener('keydown', onKey); };
  }, [go]);

  // Lenis smooth scrolling inside scenes that are taller than the viewport.
  useEffect(() => {
    const l = new Lenis({wrapper: stage.current, content: stage.current.firstElementChild, lerp: .09, smoothWheel: true});
    lenis.current = l;
    const tick = time => l.raf(time * 1000);
    gsap.ticker.add(tick);
    return () => { gsap.ticker.remove(tick); l.destroy(); };
  }, []);

  // Grid parallax + active nav indicator.
  useEffect(() => {
    const x = gsap.quickTo(grid.current, 'x', {duration: 1.2, ease: 'power3'}), y = gsap.quickTo(grid.current, 'y', {duration: 1.2, ease: 'power3'});
    const id = setInterval(() => { x(pointer.raw.x * -14); y(pointer.raw.y * -10); }, 50);
    return () => clearInterval(id);
  }, []);
  useLayoutEffect(() => {
    const btn = nav.current?.querySelector(`[data-scene="${SCENES[index].id}"]`), bar = nav.current?.querySelector('.nav-bar');
    if (btn && bar) gsap.to(bar, {x: btn.offsetLeft, width: btn.offsetWidth, duration: .6, ease: 'expo.out'});
  }, [index]);

  const Scene = SCENES[shown].Component;
  return (
    <ClickSpark sparkColor="#e9eefb" sparkSize={12} sparkRadius={26} sparkCount={10} duration={480} shape="line" className="spark-root">
      <div className="grid-layer" ref={grid} aria-hidden="true" />
      <VantaNet />
      <header className="masthead">
        <button className="brand" onClick={() => go('home')}>KineticTwin</button>
        <nav aria-label="Scenes" ref={nav}>
          {SCENES.map((sc, i) => (
            <button key={sc.id} data-scene={sc.id} aria-current={i === index ? 'page' : undefined} onClick={() => go(sc.id)}>
              <span className="nav-num">{String(i + 1).padStart(2, '0')}</span>{sc.label}
            </button>
          ))}
          <span className="nav-bar" aria-hidden="true" />
        </nav>
        <div id="status" role="status">{s.status}</div>
      </header>
      <main className="stage" ref={stage}>
        <div className="stage-inner">
          <div className="scene-wrap" ref={content}>
            <Scene go={go} index={shown} next={SCENES[shown + 1]} scenes={SCENES} />
          </div>
          <footer>Exploratory engineering MVP · No diagnosis, clinical scoring or medical claims. Captures stay in memory until you export.</footer>
        </div>
      </main>
      <div className="dock" aria-label="Scene controls">
        <button aria-label="Previous scene" disabled={index === 0} onClick={() => go(index - 1)}>←</button>
        <div className="dots">{SCENES.map((sc, i) => <button key={sc.id} aria-label={sc.title} className={i === index ? 'on' : ''} onClick={() => go(i)} />)}</div>
        <span className="count">{String(index + 1).padStart(2, '0')} / {String(SCENES.length).padStart(2, '0')}</span>
        <button aria-label="Next scene" disabled={index === SCENES.length - 1} onClick={() => go(index + 1)}>→</button>
      </div>
      <div className="wipe" ref={wipe} aria-hidden="true">
        <span className="wipe-num" /><span className="wipe-rule" /><span className="wipe-title" />
      </div>
    </ClickSpark>
  );
}
