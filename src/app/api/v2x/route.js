import { NextResponse } from 'next/server';
import { getOpenDispatch } from '../../../lib/dispatchStore';

export const dynamic = 'force-dynamic';

// Global in-memory store across Next.js dev/prod worker invocations
if (!globalThis.__SEMTOS_V2X_STATE__) {
  globalThis.__SEMTOS_V2X_STATE__ = {
    snapshot: null,
    lastUpdated: 0,
    pendingCommands: [],
  };
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const consumeCommands = searchParams.get('consumeCommands') === '1';

  const store = globalThis.__SEMTOS_V2X_STATE__;
  const commands = consumeCommands
    ? store.pendingCommands.filter(cmd => Date.now() - cmd.timestamp < (cmd.command === 'DISPATCH' ? 8000 : 1500))
    : [];
  if (consumeCommands) {
    store.pendingCommands = [];
  }

  return NextResponse.json({
    ok: true,
    snapshot: store.snapshot,
    lastUpdated: store.lastUpdated,
    snapshotAgeMs: store.snapshot ? Date.now() - store.lastUpdated : null,
    commands,
  });
}

// Keep wide-area network latency off the simulation clock. Drop intermediate frames.
function publish(store, snapshot) {
  const url = process.env.SEMTOS_RELAY;
  if (!url || store.publishing) return;
  store.publishing = true;
  // Only send simulated coordinates and phase data to the relay.
  const {timestamp,selectedCase,signals,vehicles,case1,case2,case3} = snapshot;
  fetch(new URL('/publish', url), {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2500),
    headers: {authorization: 'Bearer ' + process.env.SEMTOS_KEY, 'Content-Type':'application/json'},
    body: JSON.stringify({timestamp,selectedCase,signals,vehicles,case1,case2,case3})
  }).then(async response => {
    if (response.ok) {
      const { phones, requestedCase, report } = await response.json();
      store.phones = phones;
      if (requestedCase === selectedCase && [1,2,3].includes(requestedCase)) {
        store.phoneRequest = { id: requestedCase, time: Date.now(), report };
      }
      store.published = Date.now();
    }
  }).catch(() => {}).finally(() => { store.publishing = false; });
}

export async function POST(request) {
  try {
    const body = await request.json();
    const store = globalThis.__SEMTOS_V2X_STATE__;

    if (body.type === 'SNAPSHOT' && body.payload) {
      // Give the active run precedence over a second idle tab or the overview.
      const publisher = body.publisher || 'legacy';
      const state = body.payload;
      const current = state['case' + state.selectedCase];
      const running = current?.isSimulationRunning && !current.trafficCycleActive;
      // Route the demo phones to their paired dashboard even with an idle studio open.
      const pairedDemo = body.studioOpen && request.headers.get('origin') === 'http://127.0.0.1:8790';
      const rank = running ? 4 : state.signals?.signalPhase === 'MANUAL' ? 3
        : pairedDemo ? 2 : body.studioOpen ? 1 : 0;
      if (publisher !== store.owner && Date.now() - store.lastUpdated < 2500 && rank <= store.rank) {
        return NextResponse.json({ ok: true, phones: store.phones ?? null, cloud: false });
      }
      // Keep the approved report separate from public snapshots, including browser storage.
      if (running && store.phoneRequest?.id === state.selectedCase &&
          body.approvedAt === store.phoneRequest.time && Date.now() - body.approvedAt < 30000) {
        store.activeTrip = { ...store.phoneRequest, publisher };
      }
      if (!running || store.activeTrip?.publisher !== publisher || store.activeTrip?.id !== state.selectedCase ||
          store.activeTrip?.time !== body.approvedAt) store.activeTrip = null;
      if (store.activeTrip) {
        clearTimeout(store.tripTimeout);
        store.tripTimeout = setTimeout(() => { store.activeTrip = null; }, 5000);
      }
      store.owner = publisher;
      store.rank = rank;
      if (running || store.phoneRequest?.id !== state.selectedCase ||
          Date.now() - store.phoneRequest?.time > 30000) store.phoneRequest = null;
      store.snapshot = body.payload;
      store.lastUpdated = Date.now();
      publish(store, body.payload);
      return NextResponse.json({ ok: true,
        activeReport: store.activeTrip?.report ?? null,
        phoneRequest: Date.now() - store.phoneRequest?.time < 30000 ? store.phoneRequest : null,
        phones: Date.now() - store.published < 3500 ? store.phones : null,
        cloud: process.env.SEMTOS_RELAY?.startsWith('https:') || false
      });
    }

    if (body.type === 'COMMAND' && body.command) {
      let payload = body.payload || {};
      if (body.command === 'DISPATCH') {
        const dispatch = getOpenDispatch(payload.dispatchId);
        if (!dispatch) return NextResponse.json({ error: 'An open coordination assignment is required.' }, { status: 400 });
        if (!store.snapshot || Date.now() - store.lastUpdated >= 4500) {
          return NextResponse.json({ error: 'The dashboard disconnected. Try again in standalone mode.' }, { status: 409 });
        }
        const state = store.snapshot;
        if (state.dispatch?.id === dispatch.id) return NextResponse.json({ ok: true });
        const queued = store.pendingCommands.find(cmd =>
          cmd.command === 'DISPATCH' && Date.now() - cmd.timestamp < 8000);
        if (queued?.payload?.dispatch?.id === dispatch.id) return NextResponse.json({ ok: true });
        if (queued) return NextResponse.json({ error: 'Another dispatch is waiting for the dashboard.' }, { status: 409 });
        const active = Boolean(
          state.case1?.isSimulationRunning ||
          state.case2?.isSimulationRunning ||
          (state.case3?.isSimulationRunning && !state.case3?.trafficCycleActive)
        );
        if (active) return NextResponse.json({ error: 'A dispatch is already active in this scenario.' }, { status: 409 });
        payload = { dispatch };
      }
      store.pendingCommands.push({
        id: Date.now() + Math.random(),
        command: body.command,
        payload,
        timestamp: Date.now(),
      });
      // Keep queue bounded
      if (store.pendingCommands.length > 25) {
        store.pendingCommands.shift();
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false, error: 'Invalid message type' }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}
