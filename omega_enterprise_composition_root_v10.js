/** 
     * OMEGA ENTERPRISE COMPOSITION ROOT (V10.0.0)
     * Responsibility: Orchestration, Lifecycle, Shutdown, Sync.
     */
    (function () {
        const OMEGA_BOOT = {
            validateContract: () => {
                const req = [
                    'map', 'res-cash', 'res-oil', 'command-hub-modal', 'cabinet-full-window',
                    'econ-gdp', 'econ-debt', 'diplomacy-list', 'tab-internal', 'tab-projects'
                ];
                const missing = req.filter(id => !document.getElementById(id));
                if (missing.length > 0) throw new Error("Contract Violation: Missing IDs " + missing.join(", "));
                
                // [FIX P1] Verify Script Load Status
                const critical = ['leaflet.js', 'omega_kernel.js'];
                critical.forEach(src => {
                    if(window.__OMEGA_DIAG__.boot.scriptStatus[src] === 'ERROR') {
                        console.warn(`[OMEGA WARN] Script load warning for: ${src}`);
                    }
                });
                window.__LOG_EVENT__("ALL_CONTRACTS_VERIFIED");
            }
        };

        const triggerFatal = (msg) => {
            const screen = document.getElementById('fatal-screen');
            const msgEl = document.getElementById('fatal-msg');
            if (screen) { screen.style.display = 'flex'; msgEl.innerText = msg; }
            window.__OMEGA_DIAG__.state = "FAILED";
            if (window.Omega && window.Omega.App && window.Omega.App.stopLoop) window.Omega.App.stopLoop();
        };

        const initOmega = () => {
            if (window.__OMEGA_DIAG__.state === "RUNNING") return;
            window.__LOG_EVENT__("BOOTSTRAP_SEQUENCE_START");

            try {
                OMEGA_BOOT.validateContract();

                if (!window.Omega || !window.Omega.Kernel) throw new Error("Kernel Core Missing.");
                const kernel = window.Omega.Kernel;
                
                // [FIX P1] Single Shared Bridge Creation
                let sharedBridge = null;
                if (typeof kernel.createBridge === "function") {
                    sharedBridge = kernel.createBridge();
                    window.__LOG_EVENT__("SHARED_BRIDGE_ESTABLISHED");
                }
                
                const PE = window.PresentationEngine || window.PresentationEngine;
                let presentation;
                if (typeof PE === 'function') {
                    try {
                        presentation = new PE(kernel);
                        // [FIX P1] Inject Shared Bridge into Presentation
                        if(sharedBridge) presentation.bridge = sharedBridge; 
                        
                        // [FIX P3] Subscribe to Presentation Ready State
                        window.addEventListener('UI_INTERIOR_READY', () => window.__LOG_EVENT__("PRESENTATION_INTERIOR_READY"));
                    } catch (peErr) { console.warn("Presentation Sync Warn", peErr); }
                }

                // [OMEGA 17M] Canonical runtime controller owns the complete ministry set.
                const ministryRuntimeController = window.OMEGA_MINISTRY_RUNTIME_V1 || window.Omega?.MinistryRuntime || null;
                const MINISTRIES = ministryRuntimeController && typeof ministryRuntimeController.getIds === "function"
                    ? ministryRuntimeController.getIds()
                    : ["cabinet","defense","military","finance","economy","trade","foreign","intelligence","interior","transport","resource","health","education","technology","projects","culture","statistics"];

                if (ministryRuntimeController && typeof ministryRuntimeController.init === "function") {
                    if (!ministryRuntimeController.init(kernel)) {
                        throw new Error("17-Ministry Runtime Controller initialization failed.");
                    }
                    window.__LOG_EVENT__("MINISTRY_RUNTIME_17_CONTROLLER_READY");
                } else {
                    MINISTRIES.forEach(id => {
                        if (typeof kernel.registerMinistry === "function") kernel.registerMinistry(id);
                    });
                    console.warn("[OMEGA] Canonical 17-Ministry Runtime Controller missing; kernel-only fallback active.");
                }

                // [FIX P3] Expose System Objects
                window.Omega.App = {
                    kernel,
                    presentation,
                    bridge: sharedBridge,
                    state: "READY",
                    ministryRuntime: ministryRuntimeController,
                    simulation: window.Omega && window.Omega.Simulation ? window.Omega.Simulation : null
                };

                // [OMEGA SIMULATION AUTHORITY] Establish one canonical orchestration path.
                const simulationRuntime = window.Omega?.Simulation || null;
                if (simulationRuntime && typeof simulationRuntime.configure === "function") {
                    simulationRuntime.configure({
                        state: window.Game?.state || window.gameState || {},
                        worldEngine: window.WorldEcosystemEngine || null,
                        interoperability: window.Omega?.MinistryInteroperability || window.OmegaMinistryInteroperability || null,
                        ministryRuntime: ministryRuntimeController,
                        ministryPump: ({ turn, stepDurationMs }) => {
                            const results = [];
                            if (typeof kernel.pumpOrchestratedPipelineTick !== "function") return results;

                            // Ministry domain work is view-driven: only the ministry currently
                            // open in the player UI receives a per-turn engine tick.
                            const view = window.OmegaUIV2App?.getActiveContext?.() || null;
                            const legacyViewId = window.OmegaLayerManager?.activeMinistryId || null;
                            let viewId = view ? view.ministryId : legacyViewId;
                            if (view && !viewId) {
                                if (view.route === "economy") viewId = "treasury_finance";
                                else if (view.route === "industry") viewId = "production";
                                else if (view.route === "resources") viewId = "energy_mining";
                                else if (view.route === "home-affairs") viewId = "interior_security";
                                else if (view.route === "government" && view.governmentView !== "all-ministries") viewId = "cabinet_council";
                            }
                            const viewToRuntimeId = {
                                cabinet_council:"cabinet", defense:"defense", military:"military",
                                treasury_finance:"finance", production:"economy", trade:"trade",
                                foreign_affairs:"foreign", intelligence_cyber:"intelligence",
                                interior_security:"interior", infrastructure:"transport",
                                energy_mining:"resource", health_welfare:"health",
                                education:"education", science_research:"technology",
                                taxes:"finance", central_bank:"finance", laws:"projects",
                                mega_projects:"projects", culture:"culture", statistics:"statistics"
                            };
                            const key = String(viewId || "").trim().toLowerCase();
                            const id = viewToRuntimeId[key] || (MINISTRIES.indexOf(key) >= 0 ? key : null);
                            if (!id) return results;

                            const result = kernel.pumpOrchestratedPipelineTick(id, stepDurationMs, turn, {
                                onMessage: (message) => ministryRuntimeController?.handleMessage?.(id, message),
                                onMinistryTick: (tickDt, currentTurn, store, blackboard) => {
                                    ministryRuntimeController?.tick?.(id, tickDt, currentTurn, store, blackboard);
                                }
                            });
                            results.push({ id, result: result ?? null });
                            return results;
                        }
                    });
                    window.Omega.App.simulation = simulationRuntime;
                    window.__LOG_EVENT__("SIMULATION_COORDINATOR_CONFIGURED");
                }

                if (window.OmegaMinistry && typeof window.OmegaMinistry.createRuntime === "function") {
                    const ministryRuntime = window.OmegaMinistry.createRuntime();
                    if (ministryRuntime && typeof ministryRuntime.init === "function") {
                        ministryRuntime.init(sharedBridge);
                        window.__LOG_EVENT__("MINISTRY_RUNTIME_INIT_CALLED");
                    }
                    if (window.OMEGA_UI_ADAPTER) {
                        window.OMEGA_UI_ADAPTER.init(ministryRuntime, sharedBridge, presentation);
                        window.__LOG_EVENT__("UI_ADAPTER_MANUAL_INIT_CALLED");
                    }
                } else {
                    console.warn("[OMEGA] OmegaMinistry.createRuntime not found.");
                }

                // The simulation clock advances in 15-second steps. The 500 ms driver
                // continues polling while a day is asynchronously committing; the canonical
                // coordinator buffers elapsed time and serializes day commits without overlap.
                const SIMULATION_FRAME_INTERVAL_MS = 500;
                let isPaused = document.hidden === true;
                let loopTimerId = null;
                let loopInProgress = false;
                let shutdownRequested = false;
                let lastTime = performance.now();
                let frameTick = 0;

                // The coordinator is dormant unless the authoritative game session is running.
                // This stops the 250 ms scheduler itself, not just the game-clock's turn work.
                function simulationIsRunning() {
                    const simulation = window.Omega?.Simulation;
                    return !!(simulation && String(simulation.status || "").toUpperCase() === "RUNNING" &&
                        simulation.clock && simulation.clock.paused !== true);
                }

                window.Omega.markMinistryDirty = (id) => {
                    window.__LOG_EVENT__("MINISTRY_REFRESH_REQUEST:" + String(id || "ALL"));
                };
                window.Omega.setActiveMinistry = (id) => {
                    if (id) window.__LOG_EVENT__("MINISTRY_ACTIVE:" + String(id));
                };
                window.Omega.requestMinistryUpdate = window.Omega.markMinistryDirty;

                window.addEventListener("MINISTRY_STATE_CHANGED", () => {});
                window.addEventListener("MINISTRY_SELECTED", () => {});
                window.addEventListener("RESOURCE_STATE_UPDATED", () => {});
                window.addEventListener("POLICY_VOTE_CAST", () => {});
                window.addEventListener("DECISION_ENACTED", () => {});

                function scheduleEngineLoop(delayMs) {
                    if (isPaused || shutdownRequested || !simulationIsRunning() ||
                        loopInProgress || loopTimerId !== null) return;
                    const simulation = window.Omega?.Simulation;
                    const resolvedDelay = delayMs > 0 && simulation?.scheduler?.recommendedPollIntervalMs
                        ? simulation.scheduler.recommendedPollIntervalMs(delayMs)
                        : delayMs;
                    loopTimerId = window.setTimeout(() => {
                        loopTimerId = null;
                        engineLoop();
                    }, Math.max(0, resolvedDelay));
                }

                function reportSimulationFailure(error) {
                    try {
                        window.__OMEGA_DIAG__.errors.push({
                            msg: error?.message || String(error),
                            type: "SIMULATION_RUNTIME"
                        });
                    } catch (_) {}
                    try { window.__LOG_EVENT__("SIMULATION_STEP_FAILED"); } catch (_) {}
                }

                function engineLoop() {
                    if (isPaused || shutdownRequested || !simulationIsRunning() || loopInProgress) return;
                    loopInProgress = true;
                    try {
                        const now = performance.now();
                        // Measure each coordinator interval, not the duration of the
                        // previous day commit. Overlapping frame calls only enqueue time;
                        // SimulationCoordinator remains the sole serial turn executor.
                        const dt = Math.max(0, now - lastTime);
                        lastTime = now;
                        frameTick += 1;
                        if (window.__OMEGA_DIAG__ && window.__OMEGA_DIAG__.metrics) {
                            window.__OMEGA_DIAG__.metrics.tick = frameTick;
                        }

                        const simulation = window.Omega?.Simulation;
                        if (simulation && typeof simulation.frame === "function") {
                            const frameWork = simulation.frame(dt);
                            // Keep the clock/UI heartbeat live; completed work resets
                            // the baseline so processing time cannot shorten next day's wait.
                            Promise.resolve(frameWork).then(result => {
                                if (Number(result?.steps || 0) > 0) lastTime = performance.now();
                            }).catch(reportSimulationFailure);

                            if (simulation.clock) {
                                const dispatchUiClockTick = () => {
                                    window.dispatchEvent(new CustomEvent("OMEGA_SIMULATION_CLOCK_TICK", {
                                        detail: {
                                            frameTick,
                                            turn: simulation.clock.turn,
                                            accumulatorMs: simulation.clock.accumulatorMs,
                                            speed: simulation.clock.speed,
                                            status: simulation.status
                                        }
                                    }));
                                };
                                if (simulation.scheduler && typeof simulation.scheduler.scheduleUiRender === "function") {
                                    simulation.scheduler.scheduleUiRender("engine-clock-tick", dispatchUiClockTick);
                                } else {
                                    dispatchUiClockTick();
                                }
                            }
                        }

                        if (frameTick === 1) {
                            window.setTimeout(() => {
                                const mapInst = window.map || (window.Game && window.Game.Map && window.Game.Map.map);
                                if (mapInst && typeof mapInst.invalidateSize === 'function') mapInst.invalidateSize();
                            }, 200);
                        }
                    } catch (error) {
                        reportSimulationFailure(error);
                    } finally {
                        loopInProgress = false;
                        if (simulationIsRunning()) scheduleEngineLoop(SIMULATION_FRAME_INTERVAL_MS);
                    }
                }

                function cancelEngineTimer() {
                    if (loopTimerId !== null) window.clearTimeout(loopTimerId);
                    loopTimerId = null;
                    window.Omega?.Simulation?.scheduler?.cancelUiRenders?.();
                }
                function resumeEngineTimer() {
                    if (document.hidden === true || shutdownRequested || !simulationIsRunning()) return;
                    lastTime = performance.now();
                    scheduleEngineLoop(0);
                }
                // Expose an idempotent wake-up hook for the authoritative Play/Resume
                // control. The event-ledger subscriptions remain the primary lifecycle
                // path; this direct handoff also recovers if that notification is missed.
                if (window.Omega.App && typeof window.Omega.App === "object") {
                    window.Omega.App.resumeSimulationLoop = resumeEngineTimer;
                }
                // A paused/stopped session has no scheduled background engine work.
                if (simulationRuntime?.events && typeof simulationRuntime.events.subscribe === "function") {
                    // Session lifecycle events live on the canonical in-memory ledger, not window.
                    simulationRuntime.events.subscribe("OMEGA_GAME_SESSION_STARTED", resumeEngineTimer);
                    simulationRuntime.events.subscribe("OMEGA_GAME_SESSION_RESUMED", resumeEngineTimer);
                    simulationRuntime.events.subscribe("OMEGA_GAME_SESSION_PAUSED", cancelEngineTimer);
                    simulationRuntime.events.subscribe("OMEGA_GAME_SESSION_STOPPED", cancelEngineTimer);
                }

                document.addEventListener("visibilitychange", () => {
                    isPaused = document.hidden === true;
                    if (isPaused) {
                        if (loopTimerId !== null) window.clearTimeout(loopTimerId);
                        loopTimerId = null;
                        window.Omega?.Simulation?.scheduler?.cancelUiRenders?.();
                        window.__LOG_EVENT__("CORE_SLEEP");
                        return;
                    }
                    // Do not count time spent in the background as active simulation time.
                    lastTime = performance.now();
                    window.__LOG_EVENT__("CORE_WAKE");
                    scheduleEngineLoop(0);
                });

                // Auto transition disabled on boot so player lands cleanly on primary interface
                // if (presentation && typeof presentation.triggerTransition === "function") {
                //     presentation.triggerTransition({ ministryId: "economy" });
                // }

                // [FIX P2] Safe Dispatch
                setTimeout(() => {
                    window.__OMEGA_DIAG__.state = "RUNNING";
                    window.dispatchEvent(new CustomEvent("OMEGA_READY", { detail: window.Omega.App }));
                    window.__LOG_EVENT__("SYSTEM_LIVE_ENTERPRISE");
                }, 500);

                // [FIX P1/P2] Universal Cleanup & Shutdown
                const shutdown = () => {
                    if (shutdownRequested) return;
                    shutdownRequested = true;
                    isPaused = true;
                    if (loopTimerId !== null) window.clearTimeout(loopTimerId);
                    loopTimerId = null;
                    window.Omega?.Simulation?.scheduler?.cancelUiRenders?.();
                    window.__LOG_EVENT__("SYSTEM_SHUTDOWN_CLEANUP");
                    if (kernel && typeof kernel.stopOrchestratedPipeline === 'function') kernel.stopOrchestratedPipeline();
                    if (presentation && typeof presentation.destroy === 'function') presentation.destroy();
                };

                scheduleEngineLoop(0);
                window.Omega.App.stopLoop = shutdown;
                window.addEventListener("beforeunload", shutdown);

            } catch (err) {
                triggerFatal(err.message);
                console.error("[FATAL]", err);
            }
        };

        // [FIX P1] Boot only when window and all assets are ready
        window.addEventListener("load", initOmega);
    })();
