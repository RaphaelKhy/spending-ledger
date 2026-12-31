// Quiet demo pill shown only in demo builds (`vite --mode demo`).
// Sits inline beside the app name (and in the mobile top bar) with zero layout footprint on the
// canvas; clicking opens a compact popover with sample-data details, Reset edits, and GitHub link.
import { useState } from 'react';
import { ExternalLink, RotateCcw } from 'lucide-react';
import { repoUrl } from '../data/source';
import { monthShort } from '../lib/format';
import { useStore } from '../lib/store';
import { Popover } from './ui';

export function DemoBadge() {
  const { ledger, hasEdits, resetAll } = useStore();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const first = ledger.months[0];
  const last = ledger.months[ledger.months.length - 1];
  const span = `${monthShort(first)} ${first.slice(0, 4)} – ${monthShort(last)} ${last.slice(0, 4)}`;

  return (
    <>
      <button
        type="button"
        className={`demo-pill${hasEdits ? ' edited' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-label="Interactive demo details"
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        Demo
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} label="Interactive demo" width={280}>
          <div className="demo-pop">
            <p className="demo-pop-title">Interactive demo</p>
            <p className="demo-pop-copy">
              Sample statements from {span}. Changes to categories, tags, notes, and card colours stay in this browser.
            </p>
            {(hasEdits || repoUrl) && (
              <div className="demo-pop-actions">
                {hasEdits && (
                  <button type="button" className="btn sm" onClick={() => { resetAll(); setAnchor(null); }}>
                    <RotateCcw aria-hidden="true" /> Reset edits
                  </button>
                )}
                {repoUrl && (
                  <a className="btn sm" href={repoUrl} target="_blank" rel="noreferrer">
                    GitHub <ExternalLink aria-hidden="true" />
                  </a>
                )}
              </div>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
