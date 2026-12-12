import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const simulationSource = fs.readFileSync(path.join(root, 'omega_simulation_runtime.js'), 'utf8');
const compositionSource = fs.readFileSync(path.join(root, 'omega_enterprise_composition_root_v10.js'), 'utf8');
const STEP_MS = 15000;

function createSimulation() {
  const state = { population: {}, economy: {}, relations: {}, simulation: {} };
  const events = [];
  class TestCustomEvent {
    constructor(type, options = {}) {
      this.type = type;
      this.detail = options.detail;
    }
  }
  const sandbox = {
    console,
    Date,
    JSON,
    Object,
    Number,
    String,
    Math,
    Map,
    Set,
    WeakMap,
    Error,
    TypeError,
    Promise,
    setTimeout,
    clearTimeout,
    performance: { now: () => Date.now() },
    localStorage: {
      data: new Map(),
      setItem(key, value) { this.data.set(key, String(value)); },
      getItem(key) { return this.data.get(key) ?? null; },
      removeItem(key) { this.data.delete(key); }
    },
    CustomEvent: TestCustomEvent,
    dispatchEvent(event) { events.push(event); return true; },
    addEventListener() {},
    removeEventListener() {},
    Game: { state, currentActiveCountry: 'BGD' },
    gameState: state,
    Omega: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(simulationSource, sandbox, { filename: 'omega_simulation_runtime.js' });
  const simulation = sandbox.Omega.Simulation;
  const worldTurns = [];
  simulation.configure({
    state,
    playerCountryResolver: () => 'BGD',
    worldEngine: {
      setAuthoritativeState(rootState) { assert.strictEqual(rootState, state); },
      processSimulationTick(_duration, turn) {
        worldTurns.push(turn);
        return { advanced: true, turn };
      }
    }
  });
  simulation.createSession({ playerCountryId: 'BGD', sessionId: 'CONTINUOUS-CLOCK-TEST' });
  return { simulation, state, events, worldTurns };
}

test('continuous frame polling retains all elapsed time while one async day is committing', async () => {
  const { simulation, worldTurns } = createSimulation();
  let signalStarted;
  const firstTurnStarted = new Promise(resolve => { signalStarted = resolve; });
  let releaseFirstTurn;
  const firstTurnGate = new Promise(resolve => { releaseFirstTurn = resolve; });

  simulation.registerTurnParticipant('test.held-async-day-work', async (_event, context) => {
    if (context.turn === 1) {
      signalStarted();
      await firstTurnGate;
    }
    return { status: 'COMPLETED' };
  }, { priority: 1 });
  simulation.startSession({ playerCountryId: 'BGD' });

  const firstFrame = simulation.frame(STEP_MS);
  await firstTurnStarted;
  assert.equal(simulation.frameInProgress, true);
  assert.equal(simulation.clock.turn, 1);

  for (let index = 0; index < 5; index += 1) {
    const queued = await simulation.frame(5000);
    assert.equal(queued.busy, true, 'a poll during a turn must enqueue time, not start another turn');
    assert.equal(queued.steps, 0);
  }
  assert.equal(simulation.pendingRealDeltaMs, 25000,
    'five in-flight polls must retain more than one complete game-day interval');
  assert.equal(simulation.clock.droppedScaledTimeMs, 0,
    'elapsed time must not be discarded while a participant is pending');

  releaseFirstTurn();
  const completedFirstFrame = await firstFrame;
  assert.equal(completedFirstFrame.steps, 1);
  assert.equal(simulation.clock.turn, 1);
  assert.deepEqual(worldTurns, [1]);

  const catchUpFrame = await simulation.frame(0);
  assert.equal(catchUpFrame.steps, 1,
    'the next frame must drain one overdue day from the queued elapsed time');
  assert.equal(simulation.clock.turn, 2);
  assert.equal(simulation.clock.accumulatorMs, 10000,
    'only the unconsumed partial-day remainder should remain after catch-up');
  assert.equal(simulation.pendingRealDeltaMs, 0);
  assert.deepEqual(worldTurns, [1, 2], 'the serial day pipeline must execute exactly once per turn');
});

test('browser clock driver polls and publishes clock ticks without awaiting day completion', () => {
  const start = compositionSource.indexOf('                function engineLoop() {');
  const stop = compositionSource.indexOf('                function cancelEngineTimer()', start);
  assert.ok(start >= 0 && stop > start, 'the browser engine loop must remain discoverable');
  const engineLoop = compositionSource.slice(start, stop);

  assert.doesNotMatch(engineLoop, /\bawait\s+simulation\.frame\s*\(/,
    'the browser poll loop must not await asynchronous daily work');
  assert.match(engineLoop, /const frameWork = simulation\.frame\(dt\);/,
    'each poll must submit elapsed time to the canonical Simulation Coordinator');
  assert.match(engineLoop, /Promise\.resolve\(frameWork\)\.catch\(reportSimulationFailure\)/,
    'asynchronous turn failures must be observed rather than becoming unhandled rejections');
  assert.match(engineLoop, /scheduleUiRender\("engine-clock-tick", dispatchUiClockTick\)/,
    'the clock UI heartbeat must be published while daily work is still pending');
  assert.match(engineLoop, /scheduleEngineLoop\(SIMULATION_FRAME_INTERVAL_MS\)/,
    'the next clock poll must be scheduled independently of the day-commit promise');
  assert.match(compositionSource, /window\.Omega\.App\.resumeSimulationLoop\s*=\s*resumeEngineTimer/,
    'the Play/Resume lifecycle must have an explicit wake-up path to the browser clock driver');
});

test('coordinator buffers in-flight elapsed time without a one-day queue cap', () => {
  const start = simulationSource.indexOf('if(this.frameInProgress){');
  const stop = simulationSource.indexOf("if(this.status!=='RUNNING')", start);
  assert.ok(start >= 0 && stop > start, 'the coordinator in-flight frame guard must remain present');
  const branch = simulationSource.slice(start, stop);

  assert.match(branch, /this\.pendingRealDeltaMs\+=delta/,
    'every elapsed poll interval must be retained while a day is committing');
  assert.doesNotMatch(branch, /MAX_PENDING_REAL_DELTA_MS|IN_FLIGHT_FRAME_QUEUE_CAP/,
    'the in-flight path must not silently discard overdue game time');
});
