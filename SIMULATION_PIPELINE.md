# OMEGA Canonical Simulation Pipeline

## One authority for time

The clock owned by `Omega.Simulation` is the sole authority for in-game time. At 1x speed, the first automatic day commits after 15 seconds. Once its complete workload and finalizers finish, a fresh 15-second interval begins before the next day can commit. Time spent running Mining, Industry, Food, country AI, foreign affairs, or other day participants does not count toward that next interval. This gives every completed day a full post-work interval instead of allowing slow turns to create a rapid catch-up burst. The 2x and 5x controls remain multipliers on the same canonical clock; they do not create separate sector clocks.

Every completed turn uses the same `turn`, `stepDurationMs`, `simulationDate`, player country, and authoritative `Game.state`. Domain runtimes must derive elapsed game time from `context.stepDurationMs` or `Omega.Simulation.clock.stepDurationMs`. Do not interpret a turn as an hour or month, and do not run an independent game-time `setInterval`.

## Registering a sector or ministry

New game systems should register directly with the ordered turn runner:

```js
const unregister = Omega.Simulation.registerSubsystem(
  'my-sector.production',
  async (event, context) => {
    const { turn, day, stepDurationMs, simulationDate, countryId, state } = context;
    // Process this turn against the authoritative state.
    // Await I/O or asynchronous calculations before returning.
    // Throw if the sector cannot safely complete this turn.
    return { turn, day, status: 'COMPLETED' };
  },
  { priority: 0 }
);
```

Participant IDs are stable and unique. Registration of the same ID replaces its previous handler instead of creating duplicate ticks. Lower priorities run first; equal priorities preserve registration order. The lifecycle autosave finalizer runs last. A system registered while a turn is running starts on the next turn, so a country or sector cannot join half way through a day.

For backward compatibility, window-level `addEventListener('OMEGA_SIMULATION_TURN_COMMITTED', ...)` listeners and `Omega.Simulation.events.subscribe('OMEGA_SIMULATION_TURN_COMMITTED', ...)` subscribers are automatically adapted into awaited participants. Wildcard event-ledger subscribers still receive other event types normally, but their turn-commit callback runs once inside the ordered pipeline. The normal browser event is still published after the ordered pipeline for diagnostics and external observers; adapted listeners are suppressed during that final notification to prevent double execution. Return any promise from a legacy listener. Fire-and-forget async work is not part of a completed turn.

## Failure policy

If any participant rejects or throws, the runtime records the failed participant and error, pauses the authoritative clock, and puts the session into `ERROR`. The game must not continue into later days with one sector missing a turn. Inspect `Omega.Simulation.diagnostics().lastTurnParticipantResults` and `lastError` before resuming after a fix.

Participants should be deterministic and idempotent by turn. Persist the turn they last processed, use the supplied context rather than wall-clock time, and throw when a turn cannot safely be completed. Avoid swallowing exceptions around turn work.

## Save contract

The lifecycle autosave uses the canonical `Simulation.saveSlot('default')` and `Simulation.loadSlot('default')` APIs so there is one authoritative device save slot and one checksum/restore path. A boot or restore checkpoint is loaded or written before Play is enabled. Pressing Play reuses that checkpoint instead of serializing the same full world again. Routine state-change events are coalesced with a 1.2-second debounce and an 8-second maximum wait. On standard devices, continuous-play snapshots use detached copies so serialization, compression and IndexedDB persistence can continue without holding the next day. On constrained devices (mobile user agents, 4 GB or less reported device memory, or 4 or fewer hardware threads), routine saves instead stream from the authoritative live world under the canonical save barrier: this avoids a second full-world object graph, while the next day waits for IndexedDB persistence. Periodic checkpoints run at most once every 60 seconds (typically every four 1x game days); the same device-aware policy applies at the committed day boundary. Pause, visibility, manual-batch completion and exit still request a fresh awaited flush. The canonical writer persists to IndexedDB, falling back to the same localStorage slot only when IndexedDB is unavailable. The browser is asked for persistent-storage permission where supported; a denial does not prevent best-effort saving but means the browser may still evict the local data. Abrupt process termination can still lose up to roughly 60 seconds of progress since the last periodic snapshot. The former lifecycle IndexedDB store is retained as a read-only migration source.

No browser application can guarantee a new write after the operating system has killed its process or power has been lost. Explicit pause, visibility, manual-advance completion and exit flushes request a fresh checkpoint; abrupt process termination can still lose progress since the last periodic snapshot.

## World simulation scheduler

The tier-aware world scheduler keeps a conservative cold-start baseline of up to four active plus eight macro countries per committed game day on standard devices, and two active plus four macro countries on constrained mobile. After collecting measured country-work samples, it expands or contracts the round-robin NPC batch to fit 55% of the remaining standard turn budget or 45% on constrained devices, up to the eligible non-player roster ceiling (196 for a 197-country game). Measurements include registered country handlers and opponent evaluation, not only the final AI call. Player-tier handlers and event work finish first; the player identity is excluded from NPC selection. The 52 ms standard / 28 ms constrained hard turn budget, cooperative yields, main-thread-pressure fallback cap and persisted moving measurements remain in force. Player-authored country-to-country actions are captured in the bounded Player Action Ledger. Their target countries (trade proposals, finance/loan requests, diplomacy/treaties, military and hostile actions) receive priority ahead of background NPCs; unselected targets spill into the macro slice before round-robin work. Only events whose actor is the selected Player Country receive this boost. The target is processed at most once per turn, while the Player remains exclusively on its detailed runtime. Pending events and duplicate IDs persist in existing world state, with priority protection for war, conflict and sanctions. The player keeps the existing detailed runtime. See `docs/OMEGA_WORLD_SIMULATION_SCHEDULER_V1.md` for the runtime contract, memory limits and regression boundaries.

The clock diagnostics expose a cumulative day-work measurement in `Simulation.diagnostics().dayPerformance`: completed-day count, total work milliseconds, lifetime average, maximum and last work duration. The estimated 1x day cycle includes the required 15-second post-work wait plus the measured average work duration. The aggregate is stored in the existing simulation save state; it is telemetry only and does not alter economy ledgers.


## Country data loading and release

The compact country identity/economy baseline remains available. Large supporting records load only for the selected country and requested domain. The country runtime coalesces concurrent source-file requests, retains at most eight country/domain records and exposes explicit release methods. General and sector profile APIs return one country record, not the full global registry. The server shares concurrent source reads and evicts its parsed copy after a short idle interval. Optional datasets are excluded from the offline app-shell precache. The opponent gateway coalesces duplicate in-flight loads and omits optional raw datasets from save snapshots.
