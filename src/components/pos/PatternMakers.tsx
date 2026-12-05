import { useRef, useState } from 'react';
import PatternDesigner from './PatternDesigner';
import PixelArtMaker from './PixelArtMaker';
import './PixelArtMaker.css';

export default function PatternMakers() {
  const [tab, setTab] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const names = ['Pattern Maker', 'Pixel Art Maker'];
  return <div className="pattern-makers">
    <div className="maker-tabs" role="tablist" aria-label="Pattern tools">
      {names.map((name, index) => <button key={name} ref={element => { tabs.current[index] = element; }}
        id={`maker-tab-${index}`} type="button" role="tab" aria-selected={tab === index}
        aria-controls={`maker-panel-${index}`} tabIndex={tab === index ? 0 : -1}
        onClick={() => setTab(index)} onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
          setTab(next); tabs.current[next]?.focus();
        }}>{name}</button>)}
    </div>
    <div id="maker-panel-0" role="tabpanel" aria-labelledby="maker-tab-0" hidden={tab !== 0}>
      <PatternDesigner active={tab === 0} />
    </div>
    <div id="maker-panel-1" role="tabpanel" aria-labelledby="maker-tab-1" hidden={tab !== 1}>
      <PixelArtMaker active={tab === 1} />
    </div>
  </div>;
}
