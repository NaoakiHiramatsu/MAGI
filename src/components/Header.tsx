import { useEffect, useState } from 'react';
import { API_MODE, USE_MOCK } from '../config';
import type { DocMode, Phase } from '../types';

const PHASE_CODE: Record<Phase, string> = {
  idle: 'STBY',
  searching: 'SRCH',
  docref: 'DREF',
  deliberating: 'PROC',
  revealing: 'TALY',
  done: 'RSLV',
  error: 'FAULT',
};

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <time className="clock" dateTime={now.toISOString()}>
      {p(now.getHours())}:{p(now.getMinutes())}:{p(now.getSeconds())}
    </time>
  );
}

export function Header({ phase, searchOn, docMode }: { phase: Phase; searchOn: boolean; docMode: DocMode }) {
  return (
    <header className="top">
      <div className="top-brand">
        <span className="top-mark" aria-hidden="true" />
        <div>
          <h1>
            MAGI<span className="top-slash">//</span>
            <span className="jp">合議決裁端末</span>
          </h1>
          <div className="tag">TRI-UNIT CONSENSUS ARBITRATION · TERMINAL 07</div>
        </div>
      </div>
      <dl className="top-status">
        <div>
          <dt>LINK</dt>
          <dd className={USE_MOCK ? 'is-mock' : 'is-live'}>{USE_MOCK ? 'MOCK' : 'LIVE'}</dd>
        </div>
        <div>
          <dt>MODE</dt>
          <dd>{API_MODE === 'sequential' ? 'SEQ' : 'BATCH'}</dd>
        </div>
        <div>
          <dt>WEB</dt>
          <dd className={searchOn ? 'is-live' : undefined}>{searchOn ? 'ON' : 'OFF'}</dd>
        </div>
        <div>
          <dt>DOC</dt>
          <dd className={docMode !== 'off' ? 'is-live' : undefined}>{docMode === 'required' ? 'REQ' : docMode.toUpperCase()}</dd>
        </div>
        <div>
          <dt>STATE</dt>
          <dd className={`st-${phase}`}>{PHASE_CODE[phase]}</dd>
        </div>
        <div>
          <dt>LOCAL</dt>
          <dd>
            <Clock />
          </dd>
        </div>
      </dl>
    </header>
  );
}
