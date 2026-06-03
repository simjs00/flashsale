import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  attemptPurchase,
  fetchStatus,
  lookupPurchase,
  type PurchaseResult,
  type SaleStatus,
} from './api.js';

const POLL_INTERVAL_MS = 2_000;

export function App() {
  const [status, setStatus] = useState<SaleStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [userId, setUserId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<PurchaseResult | null>(null);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  // Poll sale status while page is visible
  useEffect(() => {
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      try {
        const s = await fetchStatus(ctrl.signal);
        setStatus(s);
        setStatusError(null);
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          setStatusError((e as Error).message);
        }
      } finally {
        if (!ctrl.signal.aborted) {
          timer = setTimeout(tick, POLL_INTERVAL_MS);
        }
      }
    };
    void tick();

    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
  }, []);

  const onBuy = useCallback(async () => {
    if (!userId.trim() || submitting) return;
    setSubmitting(true);
    setResult(null);
    try {
      const r = await attemptPurchase(userId.trim());
      setResult(r);
      // After a purchase attempt, refresh status immediately.
      void fetchStatus().then(setStatus).catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }, [userId, submitting]);

  const onCheck = useCallback(async () => {
    if (!userId.trim()) return;
    setSubmitting(true);
    try {
      const r = await lookupPurchase(userId.trim());
      setResult(
        r.purchased
          ? { status: 'already_purchased', orderId: r.orderId }
          : { status: 'error', message: 'No purchase found for this user.' },
      );
    } finally {
      setSubmitting(false);
    }
  }, [userId]);

  const countdown = useCountdownTo(status);
  const canBuy =
    status?.state === 'active' && !submitting && userId.trim().length > 0;

  return (
    <main className="container">
      <header>
        <h1>{status?.productName ?? 'Flash Sale'}</h1>
        <StatusPill status={status} statusError={statusError} />
      </header>

      <section className="card">
        <div className="row">
          <Stat label="Remaining">
            {status ? `${status.remaining} / ${status.totalStock}` : '—'}
          </Stat>
          <Stat label={status?.state === 'upcoming' ? 'Starts in' : status?.state === 'active' ? 'Ends in' : 'Window'}>
            {countdown ?? '—'}
          </Stat>
        </div>
        {status && (
          <p className="muted">
            {new Date(status.startsAt).toLocaleString()} → {new Date(status.endsAt).toLocaleString()}
          </p>
        )}
      </section>

      <section className="card">
        <label htmlFor="userId">Your email or user ID</label>
        <input
          id="userId"
          type="text"
          autoComplete="email"
          placeholder="alice@example.com"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          disabled={submitting}
        />
        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={!canBuy}
            onClick={onBuy}
          >
            {submitting ? 'Working…' : 'Buy Now'}
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!userId.trim() || submitting}
            onClick={onCheck}
          >
            Check my purchase
          </button>
        </div>
        {result && <ResultBanner result={result} />}
      </section>

      <footer>
        <small className="muted">
          Server time: {status?.serverTime ? new Date(status.serverTime).toLocaleTimeString() : '—'}
        </small>
      </footer>
    </main>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{children}</div>
    </div>
  );
}

function StatusPill({
  status,
  statusError,
}: { status: SaleStatus | null; statusError: string | null }) {
  if (statusError) return <span className="pill pill-error">connection error</span>;
  if (!status) return <span className="pill">loading…</span>;
  const labels: Record<SaleStatus['state'], string> = {
    upcoming: 'upcoming',
    active: 'live',
    ended: 'ended',
    sold_out: 'sold out',
  };
  return <span className={`pill pill-${status.state}`}>{labels[status.state]}</span>;
}

function ResultBanner({ result }: { result: PurchaseResult }) {
  const tone =
    result.status === 'success'
      ? 'ok'
      : result.status === 'already_purchased'
        ? 'info'
        : result.status === 'error'
          ? 'warn'
          : 'warn';

  const message = useMemo(() => {
    switch (result.status) {
      case 'success':
        return `🎉 Purchase confirmed — order ${result.orderId}`;
      case 'already_purchased':
        return `You already secured one — order ${result.orderId}`;
      case 'sold_out':
        return 'Sold out. Better luck next time.';
      case 'not_started':
        return 'The sale has not started yet.';
      case 'ended':
        return 'The sale has ended.';
      case 'error':
        return result.message;
    }
  }, [result]);

  return <div className={`banner banner-${tone}`}>{message}</div>;
}

function useCountdownTo(status: SaleStatus | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!status) return null;
  const target =
    status.state === 'upcoming'
      ? Date.parse(status.startsAt)
      : Date.parse(status.endsAt);
  const ms = target - now;
  if (status.state === 'ended' || status.state === 'sold_out') return 'closed';
  if (ms <= 0) return '0s';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}h ${m}m ${sec}s` : m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}
