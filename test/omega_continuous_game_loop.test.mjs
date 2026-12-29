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

test('automatic days keep a 15-second start cadence through slow work without catch-up bursts', async () => {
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
    assert.equal(queued.busy, true, 'a poll during a turn must never start another day');
    assert.equal(queued.steps, 0);
  }
  assert.equal(simulation.pendingRealDeltaMs, 0);
  assert.equal(simulation.clock.accumulatorMs, 10000,
    '25 seconds of active work retains the 10-second remainder on the authoritative clock');
  assert.equal(simulation.clock.droppedScaledTimeMs, STEP_MS,
    'one missed wall-clock slot is measured instead of becoming a catch-up day');

  releaseFirstTurn();
  const completedFirstFrame = await firstFrame;
  assert.equal(completedFirstFrame.steps, 1);
  assert.equal(simulation.clock.turn, 1);
  assert.equal(simulation.clock.accumulatorMs, 10000,
    'work elapsed time must carry forward on the authoritative clock to the next fixed start slot');
  assert.equal(simulation.pendingRealDeltaMs, 0);
  assert.deepEqual(worldTurns, [1]);

  const waitingFrame = await simulation.frame(STEP_MS - 10001);
  assert.equal(waitingFrame.steps, 0,
    'the next day must wait only for the remaining part of its 15-second start slot');
  assert.equal(simulation.clock.accumulatorMs, STEP_MS - 1);

  const nextDayFrame = await simulation.frame(1);
  assert.equal(nextDayFrame.steps, 1);
  assert.equal(simulation.clock.turn, 2);
  assert.equal(simulation.clock.accumulatorMs, 0);
  assert.equal(simulation.pendingRealDeltaMs, 0);
  assert.deepEqual(worldTurns, [1, 2], 'each serial day must execute exactly once');
});

test('one delayed browser poll commits one day and reports missed cadence slots', async () => {
  const { simulation, worldTurns } = createSimulation();
  simulation.startSession({ playerCountryId: 'BGD' });

  const result = await simulation.frame(STEP_MS * 3 + 250);
  assert.equal(result.steps, 1, 'one delayed browser poll must never replay multiple game days');
  assert.equal(simulation.clock.turn, 1);
  assert.equal(simulation.clock.accumulatorMs, 0,
    'a new day starts its own interval when the delayed poll finally runs');
  assert.equal(simulation.clock.droppedScaledTimeMs, STEP_MS * 2,
    'two complete missed wall-clock slots must be visible in clock diagnostics');
  const diagnostics = simulation.diagnostics();
  assert.equal(diagnostics.timeDiscards.last.source, 'CLOCK_MAX_STEPS_PER_FRAME');
  assert.equal(diagnostics.timeDiscards.last.droppedScaledMs, STEP_MS * 2);
  assert.deepEqual(worldTurns, [1]);
});

test('cumulative day-work timing measures every completed turn and persists its lifetime average', async () => {
  const { simulation, state } = createSimulation();
  simulation.registerTurnParticipant('test.timed-day-work', async () => {
    await new Promise(resolve => setTimeout(resolve, 4));
    return { status: 'COMPLETED' };
  }, { priority: 1 });
  const result = await simulation.advance(3, { yieldEvery: 1 });
  assert.equal(result.steps, 3);
  const diagnostics = simulation.diagnostics().dayPerformance;
  assert.equal(diagnostics.completedDays, 3);
  assert.equal(diagnostics.lastCompletedTurn, 3);
  assert.ok(diagnostics.totalWorkDurationMs > 0);
  assert.equal(diagnostics.averageWorkDurationMs,
    Number((diagnostics.totalWorkDurationMs / diagnostics.completedDays).toFixed(2)));
  assert.equal(diagnostics.targetStartToStartIntervalMsAt1x, STEP_MS);
  assert.equal(diagnostics.minimumPostWorkWaitMsAt1x, 0);
  assert.equal(diagnostics.estimatedAverageDayCycleMsAt1x,
    Math.max(STEP_MS, Math.ceil(diagnostics.averageWorkDurationMs / STEP_MS) * STEP_MS));
  const persisted = state.simulation.performanceMetricsV1.dailyWork;
  assert.equal(persisted.completedDays, 3);
  assert.equal(persisted.lastCompletedTurn, 3);
  assert.equal(persisted.averageWorkDurationMs, diagnostics.averageWorkDurationMs);
});

test('browser clock driver remains live and keeps one wall-clock cadence across completed days', () => {
  const start = compositionSource.indexOf('                function engineLoop() {');
  const stop = compositionSource.indexOf('                function cancelEngineTimer()', start);
  assert.ok(start >= 0 && stop > start, 'the browser engine loop must remain discoverable');
  const engineLoop = compositionSource.slice(start, stop);

  assert.doesNotMatch(engineLoop, /\bawait\s+simulation\.frame\s*\(/,
    'the browser poll loop must not await asynchronous daily work');
  assert.match(engineLoop, /const frameWork = simulation\.frame\(dt\);/,
    'each poll must submit elapsed time to the canonical Simulation Coordinator');
  assert.match(engineLoop, /Promise\.resolve\(frameWork\)\.catch\(reportSimulationFailure\)/,
    'asynchronous turn failures must be observed without changing the cadence baseline');
  assert.doesNotMatch(engineLoop, /lastTime\s*=\s*performance\.now\(\)/,
    'completed day work must not reset the 15-second start-to-start clock');
  assert.match(engineLoop, /\.catch\(reportSimulationFailure\)/,
    'asynchronous turn failures must be observed rather than becoming unhandled rejections');
  assert.match(engineLoop, /scheduleUiRender\("engine-clock-tick", dispatchUiClockTick\)/,
    'the clock UI heartbeat must be published while daily work is still pending');
  assert.match(engineLoop, /scheduleEngineLoop\(SIMULATION_FRAME_INTERVAL_MS\)/,
    'the next clock poll must be scheduled independently of the day-commit promise');
  assert.match(compositionSource, /window\.Omega\.App\.resumeSimulationLoop\s*=\s*resumeEngineTimer/,
    'the Play/Resume lifecycle must have an explicit wake-up path to the browser clock driver');
});

test('coordinator accounts for in-flight work and drops whole missed cadence slots', () => {
  const start = simulationSource.indexOf('if(this.frameInProgress){');
  const stop = simulationSource.indexOf("if(this.status!=='RUNNING')", start);
  assert.ok(start >= 0 && stop > start, 'the coordinator in-flight frame guard must remain present');
  const branch = simulationSource.slice(start, stop);

  assert.match(branch, /const accumulated=this\.clock\.accumulatorMs\+delta\*this\.clock\.speed/,
    'elapsed time during an active day must advance the authoritative clock at the selected speed');
  assert.match(branch, /this\.clock\.accumulatorMs=accumulated%STEP_MS/,
    'only the fractional part of a missed cadence slot may carry forward in the saved clock');
  assert.match(branch, /CLOCK_DAY_WORK_OVERRUN/,
    'whole missed cadence slots must be recorded and never replayed');
});
