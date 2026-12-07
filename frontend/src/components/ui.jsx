import SplitText from '../bits/SplitText.jsx';
import Magnet from '../bits/Magnet.jsx';
import SpotlightCard from '../bits/SpotlightCard.jsx';
import DecryptedText from '../bits/DecryptedText.jsx';
import { send, useEngine } from '../engine/store.js';

export const CARD_STYLE = {'--spotlight-card-surface': 'rgba(13,33,108,.62)', '--spotlight-card-border': 'rgba(233,238,251,.38)', '--spotlight-card-shadow': '0 24px 48px -28px rgba(3,10,40,.8)'};

export function SceneTitle({index, title, tag}) {
  return (
    <header className="scene-head reveal">
      <span className="scene-index">{String(index + 1).padStart(2, '0')}</span>
      <SplitText key={title} text={title} tag="h2" className="scene-title" textAlign="left" trigger="load" effect="rise" delay={28} duration={.9} />
      {tag && <DecryptedText text={tag} animateOn="view" sequential speed={28} className="scene-tag" parentClassName="scene-tag-wrap" encryptedClassName="scene-tag enc" />}
    </header>
  );
}

export function Panel({children, className = '', wide}) {
  return (
    <SpotlightCard className={`panel reveal ${wide ? 'wide' : ''} ${className}`} spotlightColor="#e9eefb" intensity={.12} spotlightSize={320} borderGlow={.5} grain={0} style={CARD_STYLE}>
      {children}
    </SpotlightCard>
  );
}

export function MagnetButton({children, onClick, className = 'cta'}) {
  return (
    <Magnet padding={60} magnetStrength={3} wrapperClassName="magnet">
      <button className={className} onClick={onClick}>{children}</button>
    </Magnet>
  );
}

export function NextScene({scene, go}) {
  if (!scene) return null;
  return (
    <div className="next reveal">
      <span className="eyebrow">Next scene</span>
      <MagnetButton onClick={() => go(scene.id)}>{scene.title} →</MagnetButton>
    </div>
  );
}

export function FocusSwitch() {
  const s = useEngine(), focus = s.frame && s.frame.focus;
  return (
    <div className="segmented" role="group" aria-label="Focus hand">
      {['Left', 'Right'].map(side => (
        <button key={side} className={side.toLowerCase()} aria-pressed={focus === side} disabled={!s.connected} onClick={() => send('focus', {hand: side})}>{side}</button>
      ))}
    </div>
  );
}
