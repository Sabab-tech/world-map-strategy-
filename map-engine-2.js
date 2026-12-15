/* ============================================================================
   MAP ENGINE 2: CONFIGURATION, SIMULATOR & DATA PIPELINE (Part 1)
   ============================================================================ */

// সিমুলেশনের গ্লোবাল কনফিগারেশন রুলস
Game.config = {
    "resources": {
        "food": { "base": 10, "elasticity": 0.12 },
        "oil": { "base": 25, "elasticity": 0.18 },
        "metal": { "base": 18, "elasticity": 0.14 }
    },
    "ai": {
        "aggressive": { "war": 0.8, "trade": 0.3, "loan": 0.4 },
        "greedy": { "war": 0.3, "trade": 0.9, "loan": 0.7 },
        "survival": { "war": 0.2, "trade": 0.5, "loan": 0.2 }
    },
    "bank": {
        "interest": 0.06,
        "default_limit": 0.4,
        "imf_multiplier": 1.5
    },
    "war": {
        "production_drop": 0.35,
        "trade_drop": 0.6
    },
    "tech": {
        "industrial": { "production": 1.3 },
        "financial": { "inflation": 0.8 },
        "military": { "war_power": 1.4 }
    },
    "world": {
        "inflation_base": 0.02,
        "turns": 12
    }
};

// গেম ওয়ার্ল্ডের সামগ্রিক সিমুলেশন স্টেট
Game.worldState = {
    inflation: 1.0,
    bank_liquidity: 1000,
    turn: 1
};

// ম্যাপের প্রতিটি দেশের রঙ পরিবর্তন করার জন্য স্যাটেলাইট এবং ভৌগোলিক টেরেইন কালার প্যালেট
window.getCountryColor = function(name) {
    if (!name) return "#3e592e";
    const norm = name.toLowerCase().trim();

    // বাস্তব পৃথিবীর জলবায়ু ও ভূপ্রকৃতি (Biomes) অনুযায়ী নিখুঁত স্যাটেলাইট টেরেইন কালার ম্যাপিং
    const biomeMap = {
        // Arctic Snow / Ice Sheet
        "greenland": "#dce7ee",
        "antarctica": "#e2e8f0",
        "spitsbergen": "#cbd5e1",

        // Boreal Coniferous Taiga Forest
        "russia": "#3e592e",
        "canada": "#486938",
        "sweden": "#3d572d",
        "norway": "#354e28",
        "finland": "#38522b",
        "iceland": "#6b7d8a",
        "mongolia": "#82754d",

        // Sahara & Middle East Desert Sandstone
        "saudi arabia": "#c4a36b",
        "egypt": "#c2a068",
        "algeria": "#bd9a62",
        "libya": "#c4a268",
        "western sahara": "#ba9860",
        "mauritania": "#b5945c",
        "mali": "#ac8b56",
        "niger": "#aa8954",
        "chad": "#a88752",
        "sudan": "#b3925d",
        "eritrea": "#a68550",
        "somalia": "#9e7f4c",
        "iraq": "#b3945e",
        "iran": "#a88a56",
        "pakistan": "#9c8152",
        "afghanistan": "#a18554",
        "australia": "#b38354",
        "kazakhstan": "#918155",
        "turkmenistan": "#a69360",
        "uzbekistan": "#a18f5d",
        "yemen": "#b89a66",
        "oman": "#ba9c68",

        // Sahel & Savannah Transition Zone
        "south sudan": "#827a48",
        "ethiopia": "#787644",
        "djibouti": "#a38350",
        "senegal": "#7a7d48",
        "the gambia": "#6e7844",
        "gambia": "#6e7844",
        "burkina faso": "#7f7a46",
        "nigeria": "#586938",
        "benin": "#546838",
        "togo": "#526738",
        "ghana": "#4a6334",
        "cote d'ivoire": "#466132",
        "ivory coast": "#466132",
        "liberia": "#3d5a2d",
        "sierra leone": "#3a572a",
        "guinea": "#425e2e",
        "guinea-bissau": "#456030",

        // Equatorial Tropical Jungle & Congo Basin
        "democratic republic of the congo": "#2e4d23",
        "congo": "#315025",
        "central african republic": "#4d6333",
        "cameroon": "#3f5c2d",
        "gabon": "#2d4b21",
        "equatorial guinea": "#2c4a20",
        "uganda": "#3a5929",
        "kenya": "#636d3c",
        "rwanda": "#3d5a2a",
        "burundi": "#3e5b2b",
        "tanzania": "#506233",
        "angola": "#596637",
        "zambia": "#4d6132",
        "malawi": "#485e30",
        "mozambique": "#546636",
        "zimbabwe": "#5d6b38",
        "namibia": "#968152",
        "botswana": "#88784b",
        "south africa": "#6b6e3f",
        "lesotho": "#5c643b",
        "eswatini": "#4d6032",
        "swaziland": "#4d6032",
        "madagascar": "#4c6631",
        "brazil": "#2e5225",
        "indonesia": "#294a20",
        "colombia": "#325427",
        "venezuela": "#38592c",
        "peru": "#615746",
        "malaysia": "#26471e",
        "philippines": "#2b4d22",
        "papua new guinea": "#2a4a20",
        "bangladesh": "#2e5225",
        "india": "#576b37",
        "vietnam": "#315226",

        // Temperate Woodland & Agriculture
        "united states": "#5e7a3d",
        "united states of america": "#5e7a3d",
        "usa": "#5e7a3d",
        "china": "#596e38",
        "france": "#526e38",
        "germany": "#4f6b35",
        "united kingdom": "#54703b",
        "uk": "#54703b",
        "poland": "#526d37",
        "ukraine": "#617a3f",
        "italy": "#63733c",
        "spain": "#877848",
        "turkey": "#7a7543",
        "japan": "#3a572a",
        "argentina": "#5c6d44",
        "mexico": "#857348",

        // Alpine Mountain Slate & Andes
        "chile": "#5c5548",
        "switzerland": "#50575e",
        "austria": "#4b535a",
        "nepal": "#615d54",
        "bolivia": "#736856"
    };

    if (biomeMap[norm]) return biomeMap[norm];

    let hash = 0;
    for (let i = 0; i < norm.length; i++) {
        hash = norm.charCodeAt(i) + ((hash << 5) - hash);
    }
    const satellitePalette = [
        "#486938", "#5e7a3d", "#857348", "#2e5225", "#c2a06b", 
        "#54703b", "#3e592e", "#736856", "#576b37", "#3d572d"
    ];
    return satellitePalette[Math.abs(hash) % satellitePalette.length];
};

// আমেরিকার নাম (USA) শো করার জন্য ফ্রেন্ডলি নেম ফাংশন ওভাররাইড
Game.getGameFriendlyName = function(name) {
    if (!name) return "";
    const mapping = {
        "democratic republic of the congo": "DR Congo",
        "united states of america": "USA",
        "united states": "USA",
        "united kingdom": "UK",
        "united arab emirates": "UAE"
    };
    return mapping[name.toLowerCase().trim()] || name;
};

// রিয়েল-টাইম এআই সিমুলেশন ইঞ্জিন
Game.Simulation = {
    tick() {
        // ১. ওয়ার্ল্ড ইনফ্লেশন এবং টার্ন আপডেট
        Game.worldState.inflation *= (1 + Game.config.world.inflation_base * (0.8 + Math.random() * 0.4));
        Game.worldState.turn += 1;
        
        // ২. ব্যাংকিং লোন ইন্টারেস্ট বৃদ্ধি (ক্রমান্বয়ে ও ধীরে ধীরে বাড়বে)
        Object.keys(Game.state.economy).forEach(key => {
            const econ = Game.state.economy[key];
            if (econ.debt > 0) {
                econ.debt *= (1 + Game.config.bank.interest * 0.1); 
            }
        });
        
        // ৩. ডাইনামিক এআই আচরণ মেকানিক্স (কূটনৈতিক সম্পর্ক বৈরী গেলেই কেবল যুদ্ধ ওঠে)
        const countries = Object.keys(Game.state.economy);
        const activeCountryKey = countries[Math.floor(Math.random() * countries.length)];
        const n = Game.state.economy[activeCountryKey];
        
        if (n) {
            const roll = Math.random();
            const profile = Game.config.ai[n.ai || "survival"];
            
            // যুদ্ধের সম্ভাবনা বহুগুণ কমিয়ে রিয়ালিস্টিক করা হলো
            if (roll < (profile.war * 0.02)) { 
                // শত্রুভাবাপন্ন দেশ খোঁজার লজিক
                const relationList = Game.state.relations[activeCountryKey];
                let hostileTargets = [];
                
                if (relationList) {
                    Object.keys(relationList).forEach(targetKey => {
                        if (relationList[targetKey] && relationList[targetKey].overall < -50) {
                            hostileTargets.push(targetKey);
                        }
                    });
                }
                
                // কেবল শত্রুভাবাপন্ন দেশ থাকলেই যুদ্ধ হবে, অন্যথায় দেশ শান্তিতে বাণিজ্য করবে
                if (hostileTargets.length > 0) {
                    const targetKey = hostileTargets[Math.floor(Math.random() * hostileTargets.length)];
                    const target = Game.state.economy[targetKey];
                    
                    if (target) {
                        n.production *= (1 - Game.config.war.production_drop);
                        target.production *= (1 - Game.config.war.production_drop);
                        n.trade_power *= (1 - Game.config.war.trade_drop);
                        target.trade_power *= (1 - Game.config.war.trade_drop);
                        
                        console.log(`⚔️ Geopolitical WAR declared: ${activeCountryKey} vs ${targetKey} due to hostile relations!`);
                        Game.Simulation.visualizeWar(activeCountryKey, targetKey);
                    }
                } else {
                    // শত্রু না থাকলে শান্তিতে বাণিজ্য করবে এবং অর্থ উপার্জন করবে
                    n.money += n.trade_power * 0.15 * Game.worldState.inflation;
                }
            } else if (roll < profile.war + profile.trade) {
                // সাধারণ বাণিজ্য আচরণ
                n.money += n.trade_power * 0.1 * Game.worldState.inflation;
            } else {
                // ব্যাংক থেকে লোন নেওয়া (যদি দেশটিতে টাকার ঘাটতি বা ক্রাইসিস থাকে)
                if (n.money < 200) {
                    const amount = 50;
                    Game.worldState.bank_liquidity -= amount;
                    n.money += amount;
                    n.debt += amount;
                    console.log(`🏦 Strategic Bank Loan: ${activeCountryKey} took a loan of $50.`);
                } else {
                    // টাকা পর্যাপ্ত থাকলে অর্থনৈতিক উন্নয়ন
                    n.production *= 1.02; 
                }
            }
        }
        
        // ৪. মেগা টেকনোলজি ইভেন্ট (১% অত্যন্ত বিরল চান্স)
        if (Math.random() < 0.01) {
            countries.forEach(key => {
                Game.state.economy[key].production *= Game.config.tech.industrial.production;
            });
            console.log("🧬 GLOBAL INDUSTRIAL REVOLUTION ACTIVE");
        }
    },
    
    // borer লাল ফ্ল্যাশ করার ভিজ্যুয়াল গাইড
    visualizeWar(attacker, defender) {
        if (!Game.geojsonLayer) return;
        Game.geojsonLayer.eachLayer(layer => {
            const props = layer.feature.properties || {};
            const normName = Game.getCountryId(props.ADMIN || props.name || props.NAME);
            if (normName === attacker || normName === defender) {
                layer.setStyle({ color: "#ef4444", weight: 4.5 });
                setTimeout(() => {
                    if (Game.geojsonLayer) {
                        Game.geojsonLayer.resetStyle(layer);
                    }
                }, 3000); 
            }
        });
    }
};

Game.Diplomacy = {
    _legacyRelations: {
        "BANGLADESH": { "INDIA": { hist: 40, dipl: 45 }, "PAKISTAN": { hist: -30, dipl: -20 }, "CHINA": { hist: 25, dipl: 35 } },
        "INDIA": { "PAKISTAN": { hist: -95, dipl: -90 }, "BANGLADESH": { hist: 40, dipl: 45 }, "CHINA": { hist: -40, dipl: -45 } },
        "PAKISTAN": { "CHINA": { hist: 45, dipl: 50 }, "INDIA": { hist: -95, dipl: -90 } },
        "CHINA": { "UNITED_STATES_OF_AMERICA": { hist: -25, dipl: -35 }, "RUSSIA": { hist: 30, dipl: 40 }, "PAKISTAN": { hist: 45, dipl: 50 } },
        "UNITED_STATES_OF_AMERICA": { "UNITED_KINGDOM": { hist: 45, dipl: 50 }, "ISRAEL": { hist: 40, dipl: 50 }, "RUSSIA": { hist: -80, dipl: -85 } },
        "RUSSIA": { "CHINA": { hist: 30, dipl: 40 }, "UKRAINE": { hist: -95, dipl: -95 } }
    },

    generateAllBilateralRelations(countrySubset, targetCountrySubset) {
        const allCountries = Object.keys(Game.state.economy || {});
        const requestedCountries = Array.isArray(countrySubset) ? new Set(countrySubset) : null;
        const requestedTargets = Array.isArray(targetCountrySubset) ? new Set(targetCountrySubset) : null;
        const countries = requestedCountries ? allCountries.filter(country => requestedCountries.has(country)) : allCountries;
        const targetCountries = requestedTargets ? allCountries.filter(country => requestedTargets.has(country)) : allCountries;
        if (allCountries.length === 0 || countries.length === 0) return;

        Game.state.relations = Game.state.relations || {};
        
        // RGE Engine Integration (relation_generation_engine.json)
        const rge = this._rgeEngine || (Game.state.relationEngine && Game.state.relationEngine.RELATION_GENERATION_ENGINE) || null;
        const weights = (rge && rge.weights) ? rge.weights : { historical: 0.15, diplomatic: 0.15, economic: 0.15, military: 0.10, strategic: 0.15, cultural: 0.10, intelligence: 0.05, societal: 0.05, international: 0.10 };
        const salience = (rge && rge.srie_v2_asymmetrical_salience) ? rge.srie_v2_asymmetrical_salience : {};

        function clamp(v) { return Math.max(-100, Math.min(100, Math.floor(v || 0))); }
        function diff(a, b) {
            if (a === undefined || b === undefined) return 50; 
            return 100 - Math.abs(a - b);
        }

        countries.forEach(c1 => {
            Game.state.relations[c1] = Game.state.relations[c1] || {};
            const salienceA = salience[c1] || salience[c1.replace(/_/g, " ")] || null;
            const paramsA = salienceA ? salienceA.parameters : null;

            targetCountries.forEach(c2 => {
                if (c1 === c2) return;

                const A = Game.state.economy[c1] || {};
                const B = Game.state.economy[c2] || {};
                const P = Game.state.population[c1] || {};
                const Q = Game.state.population[c2] || {};
                const salienceB = salience[c2] || salience[c2.replace(/_/g, " ")] || null;
                const paramsB = salienceB ? salienceB.parameters : null;

                // GDP and Population Logarithmic comparison
                let logA_gdp = Math.log10(A.gdp && A.gdp > 0 ? A.gdp : 1);
                let logB_gdp = Math.log10(B.gdp && B.gdp > 0 ? B.gdp : 1);
                let gdpDiff = 100 - Math.min(100, Math.abs(logA_gdp - logB_gdp) * 15);

                let logP_pop = Math.log10(P.population_2015 && P.population_2015 > 0 ? P.population_2015 : 1);
                let logQ_pop = Math.log10(Q.population_2015 && Q.population_2015 > 0 ? Q.population_2015 : 1);
                let popDiff = 100 - Math.min(100, Math.abs(logP_pop - logQ_pop) * 15);

                let historical = diff(A.ideology, B.ideology) * 0.2 + popDiff * 0.02;
                let diplomatic = diff(A.ideology, B.ideology) * 0.2;

                // SRIE Parameters Impact
                if (paramsA && paramsB) {
                    const secDiff = diff(paramsA.MIL_SECURITY_DEPENDENCY, paramsB.MIL_SECURITY_DEPENDENCY);
                    const threatDiff = diff(paramsA.REGIONAL_THREAT_FEAR, paramsB.REGIONAL_THREAT_FEAR);
                    const stabDiff = diff(paramsA.DOMESTIC_POLITICAL_STABILITY, paramsB.DOMESTIC_POLITICAL_STABILITY);
                    historical = (historical + stabDiff * 0.5) / 1.5;
                    diplomatic = (diplomatic + (100 - threatDiff) * 0.3 + secDiff * 0.3) / 1.6;
                }

                // Baseline real-world legacy relations from relations.json
                if (this._legacyRelations) {
                    const legA = this._legacyRelations[c1] || this._legacyRelations[c1.replace(/_/g, " ")];
                    if (legA && legA[c2]) {
                        const legacy = legA[c2];
                        historical += (legacy.hist || legacy.historical || 0) * 0.5;
                        diplomatic += (legacy.dipl || legacy.diplomatic || 0) * 0.5;
                    }
                }

                let economic = gdpDiff; 
                let military = diff(A.military_power, B.military_power) * 0.25;
                if (paramsA && paramsB) {
                    military += (100 - Math.abs(paramsA.MIL_MOBILIZATION_READINESS - paramsB.MIL_MOBILIZATION_READINESS)) * 0.2;
                }

                let intelligence = 50;
                if (paramsA && paramsB) {
                    intelligence = 100 - (paramsA.INTEL_COVERT_ACTIVITY_RISK + paramsB.INTEL_COVERT_ACTIVITY_RISK) * 0.5;
                }

                let cultural = diff(A.cultural_similarity, B.cultural_similarity) * 0.6;
                let strategic = diff(A.strategic_value, B.strategic_value) * 0.5;
                let societal = diff(A.stability, B.stability) * 0.2;
                let international = diff(A.alliance_score, B.alliance_score);

                let overall = (historical * weights.historical) + 
                              (diplomatic * weights.diplomatic) + 
                              (economic * weights.economic) + 
                              (military * weights.military) + 
                              (intelligence * weights.intelligence) + 
                              (cultural * weights.cultural) + 
                              (strategic * weights.strategic) + 
                              (societal * weights.societal) + 
                              (international * weights.international);
                
                const finalScore = clamp(overall);

                Game.state.relations[c1][c2] = {
                    overall: finalScore,
                    border_tension: clamp(50 - finalScore * 0.5),
                    military_threat: clamp(40 - finalScore * 0.4),
                    status: finalScore > 40 ? "Ally" : (finalScore < -30 ? "Hostile" : "Neutral"),
                    asymmetrical_salience: salienceA ? salienceA.ai_driver : "Bilateral Sovereign Balance"
                };
            });
        });
        window.GameRelationsDatabase = Game.state.relations;
        console.log(`✅ [RGE Engine] Generated Bilateral Relations for ${countries.length} nations using relation_generation_engine.json & relations.json.`);
    }
};

function mergeEconomyBaseline(liveEconomy, baselineEconomy) {
    const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
    const target = isRecord(liveEconomy) ? liveEconomy : {};
    if (!isRecord(baselineEconomy)) return target;

    const mergeMissing = function (current, baseline) {
        Object.keys(baseline).forEach(function (key) {
            if (key === '__proto__' || key === 'constructor') return;
            const baselineValue = baseline[key];
            if (!Object.prototype.hasOwnProperty.call(current, key) || current[key] === undefined) {
                current[key] = baselineValue;
                return;
            }
            if (isRecord(current[key]) && isRecord(baselineValue)) {
                mergeMissing(current[key], baselineValue);
            }
        });
    };

    mergeMissing(target, baselineEconomy);
    return target;
}

Game.DataLoader = {
    __worldLoadPromise: null,
    __countryConfigPromise: null,
    __assetsLoadPromise: null,
    __assetsLoadComplete: false,
    __assetsLoadResult: null,
    __assetsLoadingProgress: 0,
    __assetsLoadingMessage: '',
    __assetsLoadingStatus: null,

    setStartupProgress(percent, message, status) {
        this.__assetsLoadingProgress = Math.max(0, Math.min(100, Number(percent) || 0));
        this.__assetsLoadingMessage = String(message || 'Loading startup data…');
        this.__assetsLoadingStatus = status || 'loading';
        // The map becomes interactive as soon as its own geometry is drawn.
        // Supporting economy/diplomacy data continues without keeping a blocking
        // world-map loader over the already-usable map.
        if (Game.__omegaGeoJSONRenderComplete === true) return this.__assetsLoadingProgress;
        if (Game.Map && typeof Game.Map.updateMapLoadingProgress === 'function') {
            Game.Map.updateMapLoadingProgress(
                this.__assetsLoadingProgress,
                this.__assetsLoadingMessage,
                this.__assetsLoadingStatus,
                'startup'
            );
        }
        return this.__assetsLoadingProgress;
    },

    settleWorldMapRenderWaiters(error) {
        const waiters = Array.isArray(Game.__omegaGeoJSONRenderWaiters) ? Game.__omegaGeoJSONRenderWaiters.splice(0) : [];
        waiters.forEach(function (waiter) {
            try {
                if (error) waiter.reject(error);
                else waiter.resolve(Game.geojsonLayer || null);
            } catch (_) {}
        });
        return waiters.length;
    },

    waitForWorldMapRender() {
        if (Game.__omegaGeoJSONRenderComplete === true && Game.geojsonLayer) {
            return Promise.resolve(Game.geojsonLayer);
        }
        const overlay = document.getElementById('omega-map-load-overlay');
        if (overlay && overlay.getAttribute('data-state') === 'error') {
            return Promise.reject(new Error('WORLD_MAP_RENDER_FAILED: ' + (document.getElementById('omega-map-load-status')?.textContent || 'Map rendering failed.')));
        }
        if (!Game.Map.countryGeoJSON && !Game.__omegaGeoJSONPendingData && !Game.geojsonLayer) {
            return Promise.reject(new Error('WORLD_MAP_RENDER_NOT_STARTED: no canonical geography is available.'));
        }
        return new Promise((resolve, reject) => {
            if (!Array.isArray(Game.__omegaGeoJSONRenderWaiters)) Game.__omegaGeoJSONRenderWaiters = [];
            const renderToken = Number(Game.__omegaGeoJSONRenderToken) || 0;
            Game.__omegaGeoJSONRenderWaiters.push({ renderToken, resolve, reject });
            if (Game.__omegaGeoJSONRenderComplete === true && Game.geojsonLayer) {
                this.settleWorldMapRenderWaiters(null, renderToken);
                return;
            }
            if (overlay && overlay.getAttribute('data-state') === 'error') {
                this.settleWorldMapRenderWaiters(new Error('WORLD_MAP_RENDER_FAILED'), renderToken);
            }
        });
    },

    isConstrainedDevice() {
        const nav = window.navigator || {};
        const userAgent = String(nav.userAgent || '');
        const memory = Number(nav.deviceMemory);
        const cores = Number(nav.hardwareConcurrency);
        return /Android|iPhone|iPad|Mobile/i.test(userAgent) ||
            (Number.isFinite(memory) && memory > 0 && memory <= 4) ||
            (Number.isFinite(cores) && cores > 0 && cores <= 4);
    },

    getFetcher() {
        return window.fetchResilient || (async function (filename, options) {
            const response = await fetch(filename, options && options.signal ? { signal:options.signal } : undefined);
            if (!response || !response.ok) return null;
            return response.json();
        });
    },

    isPlayableCountryIdentity(country) {
        const value = country && (country.iso3 || country.alpha3 || country.cca3 ||
            country.countryIso3 || country.countryCode || country.iso2 || country.code || country.name);
        const runtime = window.OmegaCountryRuntimeData;
        try {
            if (runtime && typeof runtime.isPlayableCountry === 'function')
                return runtime.isPlayableCountry(value) === true;
        } catch (_) {}
        const pool = window.OmegaMinisterIdentityPool || window.Omega?.MinisterIdentityPool;
        try {
            if (pool && typeof pool.isPlayableCountry === 'function')
                return pool.isPlayableCountry(value) === true;
        } catch (_) {}
        const rules = window.OmegaOpponentCountryRules || window.Omega?.OpponentCountryRules;
        try {
            if (rules && typeof rules.isPlayableCountry === 'function')
                return rules.isPlayableCountry(value) === true;
        } catch (_) {}
        return false;
    },

    applyCountryConfig(countryConfig) {
        if (!Array.isArray(countryConfig)) return null;
        const playableRows = countryConfig.filter(country => this.isPlayableCountryIdentity(country));
        if (playableRows.length !== 197) {
            console.warn('[OMEGA Map] Playable country registry is incomplete; country lookup remains unavailable.',
                { expected:197, actual:playableRows.length });
            return null;
        }
        const lookup = Game.countryLookup || (Game.countryLookup = Object.create(null));
        Object.keys(lookup).forEach(key => { delete lookup[key]; });
        playableRows.forEach(function (country) {
            if (country && country.name) lookup[Game.normalizeName(country.name)] = country;
        });
        // Preserve the full geographic source for polygon/alias dependencies.
        // Only the interactive country identity/search index is playable-only.
        window.OmegaCountryDataGateway?.registerSource('countries.json', countryConfig, {
            authority:'GEOGRAPHIC_REFERENCE_WITH_197_PLAYABLE_COUNTRIES',
            playableCountryCount:playableRows.length,
            geographicIdentityCount:countryConfig.length
        });
        return countryConfig;
    },

    loadCountryConfig(fetcher) {
        if (this.__countryConfigPromise) return this.__countryConfigPromise;
        const sharedJsonLoader = !fetcher ? window.OmegaSharedJsonAssetLoader : null;
        fetcher = fetcher || this.getFetcher();
        const loader = this;
        let loaded = false, promise;
        promise = Promise.resolve().then(function () {
            if (sharedJsonLoader && typeof sharedJsonLoader.load === 'function') {
                return sharedJsonLoader.load('countries.json');
            }
            return fetcher('countries.json');
        }).then(async function (data) {
            const runtime = window.OmegaCountryRuntimeData;
            if (runtime && runtime.ready) await runtime.ready;
            const rows = loader.applyCountryConfig(data);
            loaded = !!rows;
            return rows;
        }).catch(function (error) {
            console.warn('[OMEGA Map] Country roster could not be loaded; world boundaries can still render.', error);
            return null;
        }).finally(function () {
            // A transient failure must not pin a null result for the rest of the session.
            if (!loaded && loader.__countryConfigPromise === promise) loader.__countryConfigPromise = null;
        });
        this.__countryConfigPromise = promise;
        return promise;
    },

    waitForMapRenderer(controller) {
        const startedAt = Date.now();
        return new Promise(function(resolve, reject) {
            let settled = false;
            function check() {
                if (settled) return;
                if (Game.Map && Game.Map.__omegaMapUiActive === false) {
                    settled = true;
                    resolve(null);
                    return;
                }
                const signal = controller && controller.signal;
                if (signal && signal.aborted) {
                    const aborted = new Error('Map renderer wait was cancelled.');
                    aborted.name = 'AbortError';
                    settled = true;
                    reject(aborted);
                    return;
                }
                const map = Game.Map && (Game.Map.map || window.map);
                const leaflet = window.L;
                if (map && typeof map.addLayer === 'function' &&
                    leaflet && typeof leaflet.geoJSON === 'function') {
                    if (Game.Map && !Game.Map.map) Game.Map.map = map;
                    settled = true;
                    resolve(map);
                    return;
                }
                if (Date.now() - startedAt >= 15000) {
                    const error = new Error('MAP_RENDERER_NOT_READY: Leaflet or the map surface did not become ready within 15 seconds.');
                    error.code = 'MAP_RENDERER_NOT_READY';
                    settled = true;
                    reject(error);
                    return;
                }
                window.setTimeout(check, 120);
            }
            check();
        });
    },

    loadWorldMap(fetcher) {
        if (Game.__omegaGeoJSONRenderComplete === true && Game.Map.countryGeoJSON && Game.geojsonLayer) {
            Game.Map.updateMapLoadingProgress(100, 'World map ready', 'complete');
            return Promise.resolve(Game.Map.countryGeoJSON);
        }
        // A hidden map must not start a new geometry request.
        if (Game.Map.__omegaMapUiActive === false && !this.__worldLoadPromise) {
            return Promise.resolve(Game.Map.countryGeoJSON || Game.__omegaGeoJSONPendingData || null);
        }
        if (this.__worldLoadPromise) return this.__worldLoadPromise;

        fetcher = fetcher || this.getFetcher();
        const cachedGeometry = Game.Map.countryGeoJSON || Game.__omegaGeoJSONPendingData;
        if (cachedGeometry && Game.Map.__omegaMapUiActive !== false) {
            const loader = this;
            let cachedPromise;
            Game.Map.ensureMapLoadingOverlay();
            Game.Map.updateMapLoadingProgress(2, 'Loading canonical country roster…', 'loading');
            const countriesPromise = loader.loadCountryConfig(fetcher);
            countriesPromise.then(function (rows) {
                if (rows) {
                    Game.Map.__omegaCountryStyleRefreshPending = true;
                    if (Game.__omegaGeoJSONRenderComplete === true && Game.Map.__omegaMapUiActive !== false &&
                        typeof Game.Map.refreshCountryPolygonStyles === 'function') Game.Map.refreshCountryPolygonStyles();
                }
            }).catch(function () {});
            cachedPromise = Promise.resolve().then(function () {
                return loader.waitForMapRenderer(null);
            }).then(function () {
                if (Game.Map.__omegaMapUiActive === false) return cachedGeometry;
                if (typeof Game.Map.resetIncompleteWorldRender === 'function') Game.Map.resetIncompleteWorldRender();
                Game.Map.updateMapLoadingProgress(18, 'Drawing country boundaries from cached data…', 'loading');
                Game.Map.renderGeoJSON(cachedGeometry);
                return cachedGeometry;
            }).catch(function (error) {
                if (Game.Map.__omegaMapUiActive !== false &&
                    typeof Game.Map.handleWorldMapRenderFailure === 'function') {
                    Game.Map.handleWorldMapRenderFailure(error);
                }
                return null;
            }).finally(function () {
                if (loader.__worldLoadPromise === cachedPromise) loader.__worldLoadPromise = null;
            });
            this.__worldLoadPromise = cachedPromise;
            return cachedPromise;
        }

        const loader = this;
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        Game.Map.__omegaWorldMapAbortController = controller;
        Game.Map.ensureMapLoadingOverlay();
        Game.Map.updateMapLoadingProgress(2, 'Loading canonical country roster…', 'loading');

        // The country roster and large geometry payload are independent. Start
        // both together; render the map as soon as the geometry arrives, then
        // refresh country labels/styles when canonical identity data is ready.
        const countriesPromise = this.loadCountryConfig(fetcher);
        countriesPromise.then(function (rows) {
            if (!rows) return;
            Game.Map.__omegaCountryStyleRefreshPending = true;
            if (Game.__omegaGeoJSONRenderComplete === true && Game.Map.__omegaMapUiActive !== false &&
                typeof Game.Map.refreshCountryPolygonStyles === 'function') Game.Map.refreshCountryPolygonStyles();
        }).catch(function () {});

        let promise;
        promise = Promise.resolve().then(function () {
            if (Game.Map.__omegaMapUiActive !== false) {
                Game.Map.updateMapLoadingProgress(4, 'Downloading canonical world geometry…', 'loading');
            }
            return fetcher('world.json', {
                signal:controller ? controller.signal : undefined,
                onProgress:function (ratio, received, total) {
                    if (Game.Map.__omegaMapUiActive === false) return;
                    const next = typeof ratio === 'number' ? 4 + ratio * 12 : 5;
                    const detail = total > 0
                        ? 'Downloading world geometry (' + Math.round(received / 1024) + ' KB)'
                        : 'Downloading world geometry…';
                    Game.Map.updateMapLoadingProgress(next, detail, 'loading');
                }
            });
        }).then(async function (geoData) {
            if (!geoData || typeof geoData.type !== 'string') {
                if (Game.Map.__omegaMapUiActive !== false) {
                    Game.Map.updateMapLoadingProgress(
                        Game.Map.__omegaMapLoadingProgress || 5,
                        'World map data is unavailable. Check the offline cache or network and retry.',
                        'error'
                    );
                }
                return null;
            }
            Game.Map.countryGeoJSON = geoData;
            Game.__omegaGeoJSONPendingData = geoData;
            window.OmegaCountryDataGateway?.registerSource('world.json', geoData, {
                authority:'GEOGRAPHIC_REFERENCE'
            });
            if (Game.Map.__omegaMapUiActive === false) return geoData;

            await loader.waitForMapRenderer(controller);
            if (Game.Map.__omegaMapUiActive === false) return geoData;
            Game.Map.updateMapLoadingProgress(18, 'Preparing country boundaries…', 'loading');
            Game.Map.renderGeoJSON(geoData);
            return geoData;
        }).catch(function (error) {
            const aborted = (controller && controller.signal && controller.signal.aborted) ||
                (error && error.name === 'AbortError');
            if (!aborted) {
                console.error('[OMEGA Map] World geometry load failed.', error);
                if (Game.Map.__omegaMapUiActive !== false) {
                    if (Game.Map.countryGeoJSON && typeof Game.Map.handleWorldMapRenderFailure === 'function') {
                        Game.Map.handleWorldMapRenderFailure(error);
                    } else {
                        const reason = String(error && error.message || error || 'Unknown loading error').slice(0, 150);
                        Game.Map.updateMapLoadingProgress(
                            Game.Map.__omegaMapLoadingProgress || 5,
                            'World map load failed: ' + reason + '. Retry when the map is visible.',
                            'error'
                        );
                    }
                }
            }
            return null;
        }).finally(function () {
            if (Game.Map.__omegaWorldMapAbortController === controller) Game.Map.__omegaWorldMapAbortController = null;
            if (loader.__worldLoadPromise === promise) loader.__worldLoadPromise = null;
        });
        this.__worldLoadPromise = promise;
        return promise;
    },
    async loadAssets() {
        if (this.__assetsLoadComplete && this.__assetsLoadResult) {
            return Promise.resolve(this.__assetsLoadResult);
        }
        if (this.__assetsLoadPromise) return this.__assetsLoadPromise;

        const loader = this;
        const RELATION_COUNTRIES_PER_FRAME = this.isConstrainedDevice() ? 1 : 2;
        let promise;
        promise = (async function () {
            let failedStage = 'canonical world map';
            loader.__assetsLoadResult = null;
            loader.setStartupProgress(2, 'Loading canonical country roster…', 'loading');
            try {
                const fetcher = loader.getFetcher();

                // Stage 1: country roster -> world JSON -> complete incremental boundary render.
                // The next stage is blocked until the final map frame has finished.
                const geoData = await loader.loadWorldMap(fetcher);
                if (!geoData) throw new Error('WORLD_GEOMETRY_NOT_AVAILABLE');
                failedStage = 'world boundary rendering';
                await loader.waitForWorldMapRender();

                // Preserve the original late-retry fallback: if the roster fetch failed
                // before the world request, try it once more after the map is ready.
                failedStage = 'canonical country metadata';
                const recoveredCountryConfig = await loader.loadCountryConfig(fetcher);
                if (recoveredCountryConfig && Game.__omegaGeoJSONRenderComplete === true &&
                    typeof Game.Map.refreshCountryPolygonStyles === 'function') {
                    Game.Map.refreshCountryPolygonStyles();
                }

                const startupDatasets = [
                    {
                        filename: 'population.json',
                        label: 'Population data',
                        apply: function (data) {
                            if (data && typeof data === 'object') Game.state.population = data;
                        }
                    },
                    {
                        filename: 'economy.json',
                        label: 'Economy data',
                        apply: function (data) {
                            if (data && typeof data === 'object' && !Array.isArray(data)) {
                                const liveEconomy = Game.state.economy;
                                const mergedEconomy = mergeEconomyBaseline(liveEconomy, data);
                                // A delayed startup response must not replace the live economy
                                // after production assets, inventories or ledgers already exist.
                                if (mergedEconomy !== liveEconomy) Game.state.economy = mergedEconomy;
                            }
                        }
                    },
                    {
                        filename: 'relation_generation_engine.json',
                        label: 'Relation generation rules',
                        apply: function (data) {
                            if (data && data.RELATION_GENERATION_ENGINE) {
                                Game.state.relationEngine = data;
                                if (Game.Diplomacy) Game.Diplomacy._rgeEngine = data.RELATION_GENERATION_ENGINE;
                            }
                        }
                    },
                    {
                        filename: 'relations.json',
                        label: 'Existing diplomatic relations',
                        apply: function (data) {
                            if (data && typeof data === 'object' && Game.Diplomacy) {
                                Game.Diplomacy._legacyRelations = data;
                            }
                        }
                    },
                    {
                        filename: 'ministers.json',
                        label: 'Minister profiles',
                        apply: function (data) {
                            if (data && data.ministers_database) {
                                window.OmegaMinistersDB = data.ministers_database;
                                Game.state.ministersDB = data.ministers_database;
                                if (window.OmegaCabinetUI && typeof window.OmegaCabinetUI.syncMinistersDatabase === 'function') {
                                    window.OmegaCabinetUI.syncMinistersDatabase(data.ministers_database);
                                }
                            }
                        }
                    }
                ];

                const stageCount = startupDatasets.length;
                const fetchOptional = async function (item, index) {
                    let controller = null, timer = null, request = null;
                    const supportStageStart = 46;
                    const supportStageSpan = 35;
                    const stageStart = supportStageStart + (index / stageCount) * supportStageSpan;
                    const stageSpan = supportStageSpan / stageCount;
                    try {
                        controller = typeof AbortController === 'function' ? new AbortController() : null;
                        request = Promise.resolve().then(function () {
                            return fetcher(item.filename, {
                                signal: controller ? controller.signal : undefined,
                                onProgress: function (ratio, received, total) {
                                    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return;
                                    const bounded = Math.max(0, Math.min(1, ratio));
                                    const detail = total > 0
                                        ? 'Loading ' + item.label + ' (' + Math.round(received / 1024) + ' KB)'
                                        : 'Loading ' + item.label + '…';
                                    loader.setStartupProgress(stageStart + bounded * stageSpan, detail, 'loading');
                                }
                            });
                        });
                        const timeout = new Promise(function (resolve, reject) {
                            timer = window.setTimeout(function () {
                                try { if (controller) controller.abort(); } catch (_) {}
                                const error = new Error('STARTUP_DATA_FETCH_TIMEOUT:' + item.filename);
                                error.code = 'STARTUP_DATA_FETCH_TIMEOUT';
                                reject(error);
                            }, 6500);
                        });
                        return await Promise.race([request, timeout]);
                    } catch (error) {
                        try { if (controller) controller.abort(); } catch (_) {}
                        // The timed-out request is already aborted. Do not wait for a
                        // transport that ignores AbortSignal before continuing startup.
                        console.warn('[OMEGA DataLoader] Optional startup dataset failed; the next stage will continue:', item.filename, error);
                        return null;
                    } finally {
                        if (timer !== null) window.clearTimeout(timer);
                    }
                };

                // Stage 2: these datasets have no ordering dependency. Load them
                // concurrently so five network round trips cannot serialize startup.
                failedStage = 'supporting world datasets';
                const startupData = await Promise.all(startupDatasets.map(function (item, index) {
                    loader.setStartupProgress(
                        46 + (index / stageCount) * 35,
                        'Loading supporting data (' + (index + 1) + '/' + stageCount + ')…',
                        'loading'
                    );
                    return fetchOptional(item, index);
                }));
                for (let index = 0; index < startupDatasets.length; index += 1) {
                    const item = startupDatasets[index];
                    const data = startupData[index];
                    failedStage = item.label;
                    try {
                        item.apply(data);
                    } catch (applyError) {
                        console.warn('[OMEGA DataLoader] Startup dataset could not be applied; continuing:', item.filename, applyError);
                    }
                    loader.setStartupProgress(
                        46 + ((index + 1) / stageCount) * 35,
                        data ? item.label + ' ready' : item.label + ' unavailable; continuing',
                        'loading'
                    );
                }

                // Stage 3: relation generation is awaited too. Frame yields let the
                // browser paint, but each country chunk completes before the next starts.
                failedStage = 'bilateral relation generation';
                const relationCountries = Object.keys(Game.state.economy || {});
                if (Game.Diplomacy && typeof Game.Diplomacy.generateAllBilateralRelations === 'function' && relationCountries.length) {
                    const relationsPerFrame = RELATION_COUNTRIES_PER_FRAME;
                    // Bound pair calculations, not only source-country count. One source
                    // country against the full roster was still a long task on low-end phones.
                    const relationTargetsPerFrame = loader.isConstrainedDevice() ? 16 : 32;
                    const scheduleRelationChunk = typeof window.requestAnimationFrame === 'function'
                        ? function (callback) { window.requestAnimationFrame(callback); }
                        : function (callback) { window.setTimeout(callback, 0); };
                    let relationCursor = 0;
                    let targetCursor = 0;
                    let relationPairsCompleted = 0;
                    const totalRelationPairs = relationCountries.length * Math.max(0, relationCountries.length - 1);
                    while (relationCursor < relationCountries.length) {
                        const sourceChunk = relationCountries.slice(relationCursor, relationCursor + relationsPerFrame);
                        const targetChunk = relationCountries.slice(targetCursor, targetCursor + relationTargetsPerFrame);
                        await new Promise(function (resolve) { scheduleRelationChunk(resolve); });
                        await Promise.resolve(Game.Diplomacy.generateAllBilateralRelations(sourceChunk, targetChunk));
                        relationPairsCompleted += sourceChunk.length * targetChunk.length;
                        // Self-relations are skipped by the authority; remove them from the
                        // progress estimate so the final stage reaches 100% exactly.
                        for (const country of sourceChunk) {
                            if (targetChunk.includes(country)) relationPairsCompleted -= 1;
                        }
                        targetCursor += relationTargetsPerFrame;
                        if (targetCursor >= relationCountries.length) {
                            targetCursor = 0;
                            relationCursor += sourceChunk.length;
                        }
                        const relationProgress = totalRelationPairs
                            ? Math.min(1, relationPairsCompleted / totalRelationPairs) : 1;
                        loader.setStartupProgress(
                            82 + relationProgress * 16,
                            'Preparing diplomatic links (' + Math.min(totalRelationPairs, relationPairsCompleted) + '/' + totalRelationPairs + ')…',
                            'loading'
                        );
                    }
                } else {
                    loader.setStartupProgress(98, 'Diplomatic links skipped; continuing startup…', 'loading');
                }

                // Stage 4: bind controls only after their source data is available.
                const relSelector = (Game.dom && Game.dom.relSelector) || document.getElementById('relation-selector');
                if (relSelector && Game.state.economy) {
                    relSelector.innerHTML = '<option value="NONE">-- Select Target --</option>';
                    Object.keys(Game.state.economy).sort().forEach(function (countryKey) {
                        const option = document.createElement('option');
                        option.value = countryKey;
                        option.innerText = countryKey.replace(/_/g, ' ');
                        relSelector.appendChild(option);
                    });
                }

                if (Game.state.economy) {
                    Object.keys(Game.state.economy).forEach(function (countryKey) {
                        const econ = Game.state.economy[countryKey];
                        if (!econ) return;
                        let aiType = 'survival';
                        if (econ.gdp > 500000000000) aiType = 'greedy';
                        if (countryKey === 'CHINA' || countryKey === 'USA' || countryKey === 'RUSSIA') aiType = 'aggressive';
                        if (countryKey === 'BANGLADESH') aiType = 'survival';
                        econ.ai = aiType;
                        econ.money = econ.money || 500;
                        econ.debt = econ.debt || 0;
                        econ.stock = econ.stock || { food:100, oil:80, metal:90 };
                        econ.production = econ.production || 120;
                        econ.trade_power = econ.trade_power || 100;
                    });
                }

                const result = {
                    mapLoaded: Game.__omegaGeoJSONRenderComplete === true,
                    countryCount: Array.isArray(Game.Map.countryGeoJSON && Game.Map.countryGeoJSON.features)
                        ? Game.Map.countryGeoJSON.features.length : 0,
                    
                };
                loader.__assetsLoadComplete = true;
                loader.__assetsLoadResult = result;
                loader.setStartupProgress(100, 'World and supporting data are ready', 'complete');
                return result;
            } catch (error) {
                const reason = String(error && (error.message || error.code) || error || 'Unknown startup error')
                    .replace(/\s+/g, ' ').slice(0, 180);
                const result = {
                    mapLoaded: Game.__omegaGeoJSONRenderComplete === true,
                    countryCount: Array.isArray(Game.Map.countryGeoJSON && Game.Map.countryGeoJSON.features)
                        ? Game.Map.countryGeoJSON.features.length : 0,
                    failedStage: failedStage,
                    error: reason
                };
                loader.__assetsLoadComplete = false;
                loader.__assetsLoadResult = result;
                console.error('[OMEGA DataLoader] Sequential startup pipeline paused at ' + failedStage + '.', error);
                loader.setStartupProgress(
                    loader.__assetsLoadingProgress || 2,
                    'Startup paused at ' + failedStage + ': ' + reason + '. Retry to resume.',
                    'error'
                );
                return result;
            }
        })().finally(function () {
            if (loader.__assetsLoadPromise === promise) loader.__assetsLoadPromise = null;
        });

        this.__assetsLoadPromise = promise;
        return promise;
    }
};
Game.LabelSystem = {
    updateCountryLabels() {
        if(!Game.Map.map || Game.Map.__omegaMapUiActive === false) return;
        var zoom = Game.Map.map.getZoom();
        
        Game.countryLabels.forEach(item => {
            var marker = item.marker;
            var config = item.config;
            var importance = config.importance || 3;
            var shouldShow = (zoom <= 4.2) ? (importance >= 5) : ((zoom <= 5.5) ? (importance >= 3) : true);
            
            item.shouldShow = shouldShow;
            var labelText = Game.getGameFriendlyName(config.name);
            var fontSize = Game.getFontSizeForCountry(config, zoom);

            marker.setIcon(L.divIcon({
                className: "country-label",
                html: `<div style="transform: translate(-50%, -50%); font-size:${fontSize}px; white-space: nowrap;">${labelText}</div>`,
                iconSize: [0, 0]
            }));
        });

        var visiblePositions = [];
        var sortedLabels = Game.countryLabels.slice().sort((a, b) => (b.config.importance || 3) - (a.config.importance || 3));

        sortedLabels.forEach(item => {
            var marker = item.marker;
            if (!item.shouldShow) {
                if (Game.Map.map.hasLayer(marker)) Game.Map.map.removeLayer(marker);
                return;
            }

            var point = Game.Map.map.latLngToLayerPoint(marker.getLatLng());
            var labelText = Game.getGameFriendlyName(item.config.name);
            var fontSize = Game.getFontSizeForCountry(item.config, zoom);
            var estWidth = labelText.length * (fontSize * 0.58);
            var estHeight = fontSize + 4;

            var isOverlapping = false;
            for (var i = 0; i < visiblePositions.length; i++) {
                var other = visiblePositions[i];
                var hOverlap = Math.abs(point.x - other.x) < (estWidth / 2 + other.width / 2 + 10);
                var vOverlap = Math.abs(point.y - other.y) < (estHeight / 2 + other.height / 2 + 5);
                if (hOverlap && vOverlap) { isOverlapping = true; break; }
            }

            if (isOverlapping) {
                if (Game.Map.map.hasLayer(marker)) Game.Map.map.removeLayer(marker);
            } else {
                if (!Game.Map.map.hasLayer(marker)) marker.addTo(Game.Map.map);
                visiblePositions.push({ x: point.x, y: point.y, width: estWidth, height: estHeight });
            }
        });
    }
};
/* ============================================================================
   MAP ENGINE 2: PART 2 - MAP RENDERING & HUBS (Part 2)
   ============================================================================ */

Game.Map = {
    // দেশগুলোর নাম যেন দৃষ্টিনন্দনভাবে ঠিক মাঝখানে বসে সে জন্য সেন্টার কোঅর্ডিনেট সেট করা হয়েছে
    visualCenters: { 
        "india": [22.8, 78.5], 
        "united states of america": [39.8, -98.5], 
        "unitedstates": [39.8, -98.5], 
        "russia": [61.5, 95.0], 
        "canada": [56.0, -96.0], 
        "china": [34.5, 103.5],
        "norway": [62.0, 9.0],
        "sweden": [62.0, 15.0],
        "finland": [64.0, 26.0],
        "denmark": [56.0, 10.0],
        "united kingdom": [54.5, -2.5],
        "france": [46.5, 2.5],
        "germany": [51.3, 10.5],
        "poland": [52.0, 19.3],
        "italy": [42.5, 12.5],
        "chile": [-35.0, -72.0],
        "japan": [36.0, 138.0],
        "philippines": [12.0, 122.0],
        "indonesia": [-0.78, 113.9],
        "new zealand": [-41.0, 174.0],
        "netherlands": [52.3, 5.5],
        "greece": [39.0, 22.0],
        "croatia": [44.5, 16.5]
    },
    
    init() {
        this.map = window.map;
        this.hubsGroupLayer = window.hubsGroupLayer;
        this.bindMapDOMEvents();
        this.bindMapUIProtection();

        this.map.on('zoomend', function() {
            if (Game.Map.__omegaMapUiActive === false) return;
            var currentZoom = window.map.getZoom();
            if (Game.geojsonLayer) {
                Game.geojsonLayer.eachLayer(function(layer) {
                    if (layer !== Game.selectedLayer) {
                        layer.setStyle({
                            color: "#f4f8ff",
                            opacity: 1.0,
                            weight: currentZoom > 5.5 ? 1.7 : 1.45,
                            dashArray: null
                        });
                    } else {
                        var displayName = Game.currentActiveCountry;
                        if (displayName) {
                            layer.setStyle({
                                color: "#ffd700",
                                opacity: 1.0,
                                weight: 2.5,
                                dashArray: null
                            });
                        }
                    }
                });
            }
            if (Game.currentActiveCountry) {
                Game.Map.renderCountryHubs();
            } else {
                Game.Map.renderGlobalCapitalHubs();
            }
            Game.LabelSystem.updateCountryLabels();
        });

        this.map.on('click', function() {
            if (Game.Map.__omegaMapUiActive === false) return;
            if (Game.selectedLayer && Game.geojsonLayer) {
                Game.geojsonLayer.resetStyle(Game.selectedLayer);
                Game.selectedLayer = null;
            }
            Game.currentActiveCountry = null;
            if (Game.hubsGroupLayer) Game.hubsGroupLayer.clearLayers();
            Game.Map.closeCityDetailBar();
            Game.closeCountrySelectionBar();
            Game.Map.renderGlobalCapitalHubs();
        });

        // Render global capitals on start
        setTimeout(() => {
            if (Game.Map.__omegaMapUiActive === false) return;
            this.renderGlobalCapitalHubs();
            this.bindMapUIProtection();
        }, 500);
    },

    bindMapUIProtection() {
        const protectIds = [
            'top-status-bar',
            'metric-selector-pill',
            'top-bar-dropdown-trigger',
            'map-metric-dropdown',
            'map-metric-legend',
            'resource-filter-box',
            'relation-filter-box',
            'slim-info-feed-container',
            'ui-right-controls',
            'country-selection-bar',
            'country-info-card',
            'special-map-controls',
            'ui-bottom-navigation',
            'city-detail-bar',
            'global-back-btn',
            'search-drawer',
            'events-drawer',
            'layers-drawer'
        ];
        protectIds.forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                if (typeof L !== 'undefined' && L.DomEvent) {
                    if (typeof L.DomEvent.disableClickPropagation === 'function') {
                        L.DomEvent.disableClickPropagation(el);
                    }
                    if (typeof L.DomEvent.disableScrollPropagation === 'function') {
                        L.DomEvent.disableScrollPropagation(el);
                    }
                }
                ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'mousedown'].forEach(evtType => {
                    el.addEventListener(evtType, function(e) {
                        e.stopPropagation();
                    }, { passive: true });
                });
            }
        });
        this.setupHorizontalScrollDrag();
    },

    setupHorizontalScrollDrag() {
        const scrollContainers = [
            document.querySelector('.status-resources'),
            document.getElementById('top-status-bar'),
            document.getElementById('ios-chapter-nav')
        ];

        scrollContainers.forEach(container => {
            if (!container || container._hasScrollDrag) return;
            container._hasScrollDrag = true;

            let isDown = false;
            let startX = 0;
            let scrollLeft = 0;

            container.addEventListener('pointerdown', (e) => {
                isDown = true;
                container.style.cursor = 'grabbing';
                startX = e.pageX - container.offsetLeft;
                scrollLeft = container.scrollLeft;
            });

            const onPointerMove = (e) => {
                if (!isDown) return;
                e.preventDefault();
                const x = e.pageX - container.offsetLeft;
                const walk = (x - startX) * 1.5;
                container.scrollLeft = scrollLeft - walk;
            };

            const onPointerUp = () => {
                isDown = false;
                if (container) container.style.cursor = '';
            };

            container.addEventListener('pointermove', onPointerMove);
            container.addEventListener('pointerup', onPointerUp);
            container.addEventListener('pointerleave', onPointerUp);
            container.addEventListener('pointercancel', onPointerUp);

            let touchStartX = 0;
            let touchScrollLeft = 0;
            container.addEventListener('touchstart', (e) => {
                if (e.touches && e.touches[0]) {
                    touchStartX = e.touches[0].pageX;
                    touchScrollLeft = container.scrollLeft;
                }
            }, { passive: true });

            container.addEventListener('touchmove', (e) => {
                if (e.touches && e.touches[0]) {
                    const currentX = e.touches[0].pageX;
                    const diff = touchStartX - currentX;
                    container.scrollLeft = touchScrollLeft + diff;
                }
            }, { passive: true });
        });
    },

    bindMapDOMEvents() {
        const self = this;
        const resSel = Game.dom.resSelector; 
        if (resSel) {
            resSel.addEventListener('change', (e) => self.applyResourceMapFilter(e.target.value));
        }
        const relSel = Game.dom.relSelector; 
        if (relSel) {
            relSel.addEventListener('change', (e) => self.applyRelationsMapFilter(e.target.value));
        }
    },

    renderOceanLabels() {
        window.oceanLabelsList.forEach(ocean => {
            L.marker([ocean.lat, ocean.lng], {
                icon: L.divIcon({
                    className: "ocean-label",
                    html: `<div class="ocean-label-text" style="transform: translate(-50%, -50%); font-size: ${ocean.fontSize}px; white-space: nowrap;">${ocean.name}</div>`,
                    iconSize: [0, 0]
                }),
                interactive: false
            }).addTo(this.map);
        });
    },

    renderCountryHubs() {
        if (!this.hubsGroupLayer) return;
        this.hubsGroupLayer.clearLayers();
        const countryName = Game.currentActiveCountry;
        if (!countryName) return;

        // Resource and city markers are mutually exclusive. Only suppress cities while
        // the authoritative resource mode is active, not merely while its menu is open.
        if ((this.resourceState && this.resourceState.enabled) || this.isResourceModeActive) return;

        const countryId = Game.getCountryId(countryName);
        const registry = Game.locationsRegistry || {};
        const countryData = registry[countryId] || registry[Game.normalizeName(countryName)] || {};
        const hubs = [];
        const seenNames = new Set();
        const normalizeCityName = value => String(value == null ? '' : value)
            .normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');

        const appendHub = (row, role) => {
            if (!row || typeof row !== 'object') return;
            const name = String(row.name || row.cityName || row.city || row.label || '').trim();
            if (!name) return;
            const nameKey = normalizeCityName(name);
            if (nameKey && seenNames.has(nameKey)) return;

            const coordinates = row.coordinates || row.location && row.location.coordinates || {};
            const latitude = Number(row.lat ?? row.latitude ?? coordinates.lat ?? coordinates.latitude);
            const longitude = Number(row.lon ?? row.lng ?? row.longitude ?? coordinates.lon ?? coordinates.lng ?? coordinates.longitude);
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
                latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return;

            if (nameKey) seenNames.add(nameKey);
            const actualRole = row.isCapital === true || String(row.role || role || '').toLowerCase() === 'capital'
                ? 'capital'
                : String(row.role || role || 'city').toLowerCase();
            hubs.push(Object.assign({}, row, { name, lat: latitude, lon: longitude, role: actualRole }));
        };

        // Preserve the detailed hub registry when it exists.
        appendHub(countryData.capital, 'capital');
        ['economic', 'military', 'secret', 'cities'].forEach(role => {
            const items = countryData[role];
            if (Array.isArray(items)) items.forEach(item => appendHub(item, role === 'cities' ? 'city' : role));
        });

        // cities.json is owned by the country runtime, not locationsRegistry.
        // Read only the selected country's indexed rows; legacy data groups hubs by role.
        const countryRuntime = window.OmegaCountryRuntimeData;
        if (countryRuntime && typeof countryRuntime.getCities === 'function') {
            try {
                const runtimeCities = countryRuntime.getCities(countryName);
                if (Array.isArray(runtimeCities)) runtimeCities.forEach(city => appendHub(city, city && city.role || 'city'));

                // The map can become interactive before cities.json finishes loading.
                // Schedule one refresh per selected country once the existing runtime is ready.
                if ((!Array.isArray(runtimeCities) || runtimeCities.length === 0) &&
                    typeof countryRuntime.isReady === 'function' && !countryRuntime.isReady() &&
                    countryRuntime.ready && typeof countryRuntime.ready.then === 'function') {
                    const pending = window.__OMEGA_CITY_RUNTIME_REFRESH_PENDING__ ||
                        (window.__OMEGA_CITY_RUNTIME_REFRESH_PENDING__ = new Set());
                    const pendingKey = Game.getCountryId(countryName) || countryName;
                    if (!pending.has(pendingKey)) {
                        pending.add(pendingKey);
                        Promise.resolve(countryRuntime.ready).then(ready => {
                            pending.delete(pendingKey);
                            if (ready && Game.currentActiveCountry === countryName &&
                                !(Game.Map.resourceState && Game.Map.resourceState.enabled) &&
                                typeof Game.Map.renderCountryHubs === 'function') {
                                Game.Map.renderCountryHubs();
                            }
                        }).catch(() => pending.delete(pendingKey));
                    }
                }
            } catch (error) {
                console.warn('[OMEGA Map] Selected-country city lookup failed:', error);
            }
        }

        const currentZoom = this.map ? this.map.getZoom() : 4;
        // Show a limited summary at world scale, then all recorded hubs for the selected country when zoomed in.
        const visibleHubs = hubs.slice(0, currentZoom < 3.2 ? 8 : 60);
        visibleHubs.forEach(hub => {
            const roleColor = hub.role === 'capital' ? '#ffd700'
                : hub.role === 'economic' ? '#f59e0b'
                : hub.role === 'military' ? '#ef4444'
                : hub.role === 'secret' ? '#a855f7' : '#00e5ff';
            const roleTitle = hub.role === 'capital' ? 'Capital Command Hub'
                : hub.role === 'economic' ? 'Industrial Economic Hub'
                : hub.role === 'military' ? 'Military Defense Station'
                : hub.role === 'secret' ? 'Strategic Intelligence Base' : 'City';

            const hubIcon = L.divIcon({
                className: 'city-btn-marker-container',
                html: `
                    <div class="city-btn-marker" style="
                        border-color: ${roleColor};
                        box-shadow: 0 0 4px ${roleColor}44;
                        padding: 1px 4px;
                    ">
                        <span class="city-btn-dot" style="background: ${roleColor}; box-shadow: 0 0 4px ${roleColor}; width: 4px; height: 4px;"></span>
                        <span class="city-btn-label" style="font-size: 7.5px;">${hub.name}</span>
                    </div>
                `,
                iconSize: [0, 0]
            });

            const hubMarker = L.marker([hub.lat, hub.lon], { icon: hubIcon });
            hubMarker.on('click', function (event) {
                L.DomEvent.stopPropagation(event);
                Game.Map.openCityDetailBar(hub, countryName, roleColor, roleTitle);
            });
            this.hubsGroupLayer.addLayer(hubMarker);
        });
    },
    renderGlobalCapitalHubs() {
        if (!this.hubsGroupLayer) return;
        this.hubsGroupLayer.clearLayers(); // Clean slate, do not render global hubs when unselected
    },

    renderOceanLabels() {
        if (!this.map) return;
        if (this.oceanLayerGroup) {
            this.oceanLayerGroup.clearLayers();
        } else {
            this.oceanLayerGroup = L.layerGroup().addTo(this.map);
        }

        var zoom = this.map.getZoom();

        var oceans = [
            { name: "PACIFIC OCEAN", lat: -10, lng: -140, size: 13 },
            { name: "NORTH ATLANTIC OCEAN", lat: 30, lng: -45, size: 12 },
            { name: "SOUTH ATLANTIC OCEAN", lat: -25, lng: -20, size: 11 },
            { name: "INDIAN OCEAN", lat: -22, lng: 80, size: 12 },
            { name: "ARCTIC OCEAN", lat: 83, lng: 10, size: 12 },
            { name: "SOUTHERN OCEAN", lat: -65, lng: 0, size: 11 },
            { name: "MEDITERRANEAN SEA", lat: 34, lng: 18, size: 9 },
            { name: "BAY OF BENGAL", lat: 14, lng: 88, size: 9 },
            { name: "ARABIAN SEA", lat: 15, lng: 64, size: 9 },
            { name: "CARIBBEAN SEA", lat: 15, lng: -75, size: 9 }
        ];

        oceans.forEach(o => {
            if (o.size <= 9 && zoom < 3.8) return;

            var icon = L.divIcon({
                className: 'ocean-label-marker',
                html: `<div style="
                    font-family: 'Share Tech Mono', 'Cinzel', monospace;
                    font-size: ${o.size}px;
                    font-style: italic;
                    font-weight: 600;
                    color: rgba(56, 189, 248, 0.42);
                    letter-spacing: 3px;
                    text-transform: uppercase;
                    white-space: nowrap;
                    pointer-events: none;
                    user-select: none;
                    text-shadow: 0 0 8px rgba(0, 0, 0, 0.95);
                    transform: translate(-50%, -50%);
                ">${o.name}</div>`,
                iconSize: [0, 0]
            });

            var m = L.marker([o.lat, o.lng], { icon: icon, interactive: false });
            this.oceanLayerGroup.addLayer(m);
        });
    },

    openCityDetailBar(hub, countryName, roleColor, roleTitle) {
        const bar = document.getElementById('city-detail-bar');
        if (!bar) return;

        const dot = document.getElementById('city-bar-role-dot');
        const elName = document.getElementById('city-bar-name');
        const elTag = document.getElementById('city-bar-tag');
        const elType = document.getElementById('city-bar-type');
        const elCoords = document.getElementById('city-bar-coords');
        const elPop = document.getElementById('city-bar-pop');
        const elDesc = document.getElementById('city-bar-desc');

        const themeColor = roleColor || '#00e5ff';

        if (dot) {
            dot.style.background = themeColor;
            dot.style.boxShadow = `0 0 12px ${themeColor}`;
        }
        if (elName) elName.innerText = (hub.name || "CITY HUB").toUpperCase();
        if (elTag) elTag.innerText = `${(roleTitle || hub.role || 'HUB').toUpperCase()} • ${countryName ? countryName.toUpperCase() : 'SOVEREIGN STATE'}`;
        if (elType) elType.innerText = (hub.type || hub.role || 'Political / Administrative').toUpperCase();
        
        const lat = hub.lat ? Number(hub.lat).toFixed(2) : '0.00';
        const lonVal = hub.lon !== undefined ? hub.lon : hub.lng;
        const lon = lonVal !== undefined ? Number(lonVal).toFixed(2) : '0.00';
        if (elCoords) elCoords.innerText = `${lat}°N, ${lon}°E`;

        const countryRuntime = window.OmegaCountryRuntimeData;
        const normalizeCity = value => String(value == null ? '' : value).normalize('NFKC')
            .trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
        const cityRecords = countryRuntime && typeof countryRuntime.getCities === 'function'
            ? countryRuntime.getCities(countryName || (Game && Game.currentActiveCountry) || '') : [];
        const cityRecord = Array.isArray(cityRecords)
            ? cityRecords.find(row => normalizeCity(row && (row.name || row.city || row.cityName)) === normalizeCity(hub && hub.name))
            : null;
        const cityPopulation = [
            hub && hub.population,
            cityRecord && cityRecord.population,
            cityRecord && cityRecord.populationTotal,
            cityRecord && cityRecord.population_total,
            cityRecord && cityRecord.population_2015
        ].find(value => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === ''));
        const hasNumericPopulation = cityPopulation !== undefined &&
            cityPopulation !== null && cityPopulation !== '' && Number.isFinite(Number(cityPopulation));
        const popVal = cityPopulation === undefined ? 'NOT RECORDED'
            : (hasNumericPopulation ? Game.formatPopulationNumber(Number(cityPopulation)) : String(cityPopulation));
        if (elPop) {
            elPop.innerText = popVal;
            elPop.title = cityPopulation === undefined ? 'City population is not recorded for this location.'
                : (hub && hub.population !== null && hub.population !== undefined && hub.population !== ''
                    ? 'Source: current city-hub record'
                    : 'Source: shared country runtime city record');
        }

        if (elDesc) elDesc.innerText = hub.description || 'Primary regional administrative, industrial, and strategic installation.';

        bar.style.borderColor = themeColor;
        bar.style.boxShadow = `0 20px 60px rgba(0,0,0,0.92), 0 0 35px ${themeColor}40`;
        bar.classList.add('active');

        // Automatically vanish all other buttons, selection bar & navigation overlays while city detail card is open
        const selBar = document.getElementById('country-selection-bar');
        if (selBar) {
            selBar.classList.add('hidden');
            selBar.style.display = 'none';
        }
        document.body.classList.add('city-focus-active');
    },

    closeCityDetailBar() {
        const bar = document.getElementById('city-detail-bar');
        if (bar) bar.classList.remove('active');
        document.body.classList.remove('city-focus-active');
    },

    actionUpgradeCity() {
        const elName = document.getElementById('city-bar-name');
        const name = elName ? elName.innerText : 'City';
        if (window.OMEGA_UI_ADAPTER && typeof window.OMEGA_UI_ADAPTER.showAdvisePopup === 'function') {
            window.OMEGA_UI_ADAPTER.showAdvisePopup("INFRASTRUCTURE UPGRADE", `Initiated high-speed infrastructure expansion for ${name}. Treasury allocated!`);
        } else if (typeof Game.showNotification === 'function') {
            Game.showNotification("INFRASTRUCTURE UPGRADE", `Upgrading hub infrastructure for ${name}`, "info");
        }
    },

    actionGarrisonCity() {
        const elName = document.getElementById('city-bar-name');
        const name = elName ? elName.innerText : 'City';
        if (window.OMEGA_UI_ADAPTER && typeof window.OMEGA_UI_ADAPTER.showAdvisePopup === 'function') {
            window.OMEGA_UI_ADAPTER.showAdvisePopup("SECURITY DEPLOYMENT", `Stationed regional defense garrison and tactical forces at ${name}. Defense level boosted!`);
        } else if (typeof Game.showNotification === 'function') {
            Game.showNotification("SECURITY GARRISON", `Stationed defense forces at ${name}`, "info");
        }
    }
};

/* ============================================================================
   MAP ENGINE 2: PART 3 - GEOJSON OVERLAYS & BOOTSTRAP
   ============================================================================ */

Game.Map.__omegaMapUiActive = true;
Game.Map.__omegaDetachedLayers = [];
Game.Map.__omegaMapRootDisplay = null;
Game.Map.__omegaMapLoadingProgress = 0;

Game.Map.updateMapLoadingProgress = function(percent, message, status, source) {
    const overlay = document.getElementById('omega-map-load-overlay');
    const progress = document.getElementById('omega-map-load-progress');
    const percentLabel = document.getElementById('omega-map-load-percent');
    const progressBar = document.querySelector('#omega-map-load-overlay [role="progressbar"]');
    const statusLabel = document.getElementById('omega-map-load-status');
    const mapRoot = document.getElementById('render-engine-root');
    const retryButton = document.getElementById('omega-map-load-retry');
    const startupLoader = Game.DataLoader;
    const coordinatedStartupActive = !!(startupLoader && startupLoader.__assetsLoadPromise &&
        startupLoader.__assetsLoadComplete !== true);
    const isStartupProgressUpdate = source === 'startup';
    const rawPercent = Math.max(0, Math.min(100, Number(percent) || 0));
    const mapGeometryReady = Game.__omegaGeoJSONRenderComplete === true;
    const bounded = mapGeometryReady ? 100 :
        (coordinatedStartupActive && !isStartupProgressUpdate
            ? Math.min(45, 2 + rawPercent * 0.43)
            : rawPercent);
    // The blocking map overlay belongs to the map geometry stage, not the
    // independent supporting-data pipeline. Once boundaries are rendered,
    // its terminal state must not regress when a late progress callback arrives.
    const effectiveStatus = mapGeometryReady ? 'complete' :
        (coordinatedStartupActive && !isStartupProgressUpdate && status === 'complete'
            ? 'loading' : status);
    if (coordinatedStartupActive && !isStartupProgressUpdate && !mapGeometryReady) {
        startupLoader.__assetsLoadingProgress = bounded;
        startupLoader.__assetsLoadingMessage = String(message || 'Preparing world map…');
        startupLoader.__assetsLoadingStatus = effectiveStatus || 'loading';
    }
    this.__omegaMapLoadingProgress = bounded;
    if (!overlay || this.__omegaMapUiActive === false) return;
    overlay.classList.remove('is-hidden');
    overlay.setAttribute('aria-hidden', 'false');
    overlay.setAttribute('aria-busy', effectiveStatus === 'loading' ? 'true' : 'false');
    overlay.setAttribute('data-state', effectiveStatus || 'loading');
    if (mapRoot) mapRoot.setAttribute('data-omega-map-loading', 'true');
    if (progress) progress.style.width = bounded + '%';
    if (progressBar) progressBar.setAttribute('aria-valuenow', String(Math.floor(bounded)));
    if (percentLabel) percentLabel.textContent = Math.floor(bounded) + '%';
    if (statusLabel && message) statusLabel.textContent = String(message);
    if (retryButton) retryButton.hidden = effectiveStatus !== 'error';
    if (effectiveStatus === 'complete') {
        const map = this.map || window.map;
        if (map && typeof map.invalidateSize === 'function') {
            window.setTimeout(function () {
                if (Game.Map.__omegaMapUiActive !== false) map.invalidateSize({ pan:false, debounceMoveend:true });
            }, 0);
        }
        window.setTimeout(function () {
            if (Game.Map.__omegaMapUiActive !== false &&
                Game.__omegaGeoJSONRenderComplete === true && overlay.getAttribute('data-state') === 'complete') {
                overlay.classList.add('is-hidden');
                overlay.setAttribute('aria-hidden', 'true');
                const mapRoot = document.getElementById('render-engine-root');
                if (mapRoot) mapRoot.removeAttribute('data-omega-map-loading');
            }
        }, 260);
    }
};
Game.Map.resetIncompleteWorldRender = function() {
    if (Game.__omegaGeoJSONRenderComplete === true) return false;
    const map = this.map || window.map;
    const frame = Game.__omegaGeoJSONRenderFrame;
    if (frame !== null && frame !== undefined && typeof window.cancelAnimationFrame === 'function') {
        try { window.cancelAnimationFrame(frame); } catch (_) {}
    }
    Game.__omegaGeoJSONRenderFrame = null;
    Game.__omegaGeoJSONRenderToken = (Number(Game.__omegaGeoJSONRenderToken) || 0) + 1;
    Game.__omegaGeoJSONRenderPaused = false;
    Game.__omegaGeoJSONResumeRender = null;
    const layer = Game.geojsonLayer;
    if (layer && map && typeof map.removeLayer === 'function') {
        try { if (!map.hasLayer || map.hasLayer(layer)) map.removeLayer(layer); } catch (_) {}
    }
    if (Array.isArray(Game.countryLabels)) {
        Game.countryLabels.forEach(function(row) {
            const marker = row && row.marker;
            if (!marker || !map || typeof map.removeLayer !== 'function') return;
            try { if (!map.hasLayer || map.hasLayer(marker)) map.removeLayer(marker); } catch (_) {}
        });
        Game.countryLabels.length = 0;
    }
    Game.geojsonLayer = null;
    Game.__omegaGeoJSONSource = null;
    Game.__omegaGeoJSONRenderComplete = false;
    return true;
};
Game.Map.handleWorldMapRenderFailure = function(error) {
    const reason = String(error && (error.message || error.code) || error || 'Unknown renderer error')
        .replace(/\s+/g, ' ').slice(0, 150);
    if (Game.DataLoader && typeof Game.DataLoader.settleWorldMapRenderWaiters === 'function') {
        Game.DataLoader.settleWorldMapRenderWaiters(new Error('WORLD_MAP_RENDER_FAILED: ' + reason), Game.__omegaGeoJSONRenderToken);
    }
    this.resetIncompleteWorldRender();
    this.updateMapLoadingProgress(
        Math.max(18, Number(this.__omegaMapLoadingProgress) || 18),
        'Map drawing failed: ' + reason + '. Downloaded geography is retained; retry will reuse it.',
        'error'
    );
};
Game.Map.ensureMapLoadingOverlay = function() {
    const retryButton = document.getElementById('omega-map-load-retry');
    if (retryButton && !retryButton.__omegaBound) {
        retryButton.__omegaBound = true;
        retryButton.addEventListener('click', function () {
            if (Game.Map.__omegaMapUiActive === false) return;
            if (Game.DataLoader && typeof Game.DataLoader.loadAssets === 'function') {
                Game.DataLoader.loadAssets();
            }
        });
    }
};
Game.Map.setUiActive = function(active) {
    const nextActive = active === true;
    if (this.__omegaMapUiActive === nextActive) return true;
    this.__omegaMapUiActive = nextActive;
    const root = document.getElementById('render-engine-root');
    const map = this.map || window.map;

    if (!nextActive) {
        const overlay = document.getElementById('omega-map-load-overlay');
        if (overlay) {
            overlay.classList.add('is-hidden');
            overlay.setAttribute('aria-hidden', 'true');
            overlay.setAttribute('aria-busy', 'false');
        }
        if (root) root.removeAttribute('data-omega-map-loading');
        if (Game.__omegaGeoJSONRenderFrame !== null && Game.__omegaGeoJSONRenderFrame !== undefined &&
            typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(Game.__omegaGeoJSONRenderFrame);
        }
        Game.__omegaGeoJSONRenderFrame = null;
        if (Game.__omegaGeoJSONRenderComplete !== true) Game.__omegaGeoJSONRenderPaused = true;

        // Suspend only the map container and its animation frame. Keep the
        // request, GeoJSON object, Leaflet layers and feature cursor alive so
        // returning from a ministry resumes instead of downloading/rebuilding.
        this.__omegaDetachedLayers = this.__omegaDetachedLayers || [];
        if (root) {
            if (this.__omegaMapRootDisplay === null) this.__omegaMapRootDisplay = root.style.display || '';
            root.setAttribute('data-omega-map-suspended', 'true');
            root.style.display = 'none';
        }
        return true;
    }

    if (root) {
        root.style.display = this.__omegaMapRootDisplay === null ? '' : this.__omegaMapRootDisplay;
        root.removeAttribute('data-omega-map-suspended');
    }
    if (map) {
        // Existing Leaflet layers were deliberately left attached while hidden.
        this.__omegaDetachedLayers = [];
        if (Game.__omegaGeoJSONRenderComplete === true &&
            Game.Map.__omegaCountryStyleRefreshPending === true &&
            typeof Game.Map.refreshCountryPolygonStyles === 'function') {
            Game.Map.refreshCountryPolygonStyles();
        }
        if (typeof map.invalidateSize === 'function') {
            window.requestAnimationFrame(function () {
                if (Game.Map.__omegaMapUiActive !== false) map.invalidateSize({ pan:false, debounceMoveend:true });
            });
        }
    }

    if (Game.__omegaGeoJSONRenderComplete === true && this.countryGeoJSON) {
        const startupLoader = Game.DataLoader;
        if (startupLoader && startupLoader.__assetsLoadingStatus === 'loading' &&
            typeof startupLoader.setStartupProgress === 'function') {
            startupLoader.setStartupProgress(
                startupLoader.__assetsLoadingProgress || 0,
                startupLoader.__assetsLoadingMessage || 'Loading supporting world data…',
                'loading'
            );
        } else if (startupLoader && startupLoader.__assetsLoadingStatus === 'error' &&
            !startupLoader.__assetsLoadComplete &&
            typeof startupLoader.setStartupProgress === 'function') {
            startupLoader.setStartupProgress(
                startupLoader.__assetsLoadingProgress || 2,
                startupLoader.__assetsLoadingMessage || 'Startup paused. Retry to resume.',
                'error'
            );
        } else {
            // A fully initialized cached map does not flash the startup loader on ministry exit.
            var readyOverlay = document.getElementById('omega-map-load-overlay');
            if (readyOverlay) {
                readyOverlay.classList.add('is-hidden');
                readyOverlay.setAttribute('aria-hidden', 'true');
                readyOverlay.setAttribute('aria-busy', 'false');
            }
            if (root) root.removeAttribute('data-omega-map-loading');
        }
    } else {
        this.updateMapLoadingProgress(this.__omegaMapLoadingProgress || 2, 'Preparing world map…', 'loading');
        if (typeof Game.__omegaGeoJSONResumeRender === 'function') {
            Game.__omegaGeoJSONResumeRender();
        } else if (this.countryGeoJSON && !Game.geojsonLayer &&
            Game.DataLoader && typeof Game.DataLoader.loadWorldMap === 'function') {
            const loader = Game.DataLoader;
            const resumeCachedMap = function() {
                window.setTimeout(function () {
                    if (Game.Map.__omegaMapUiActive !== false &&
                        Game.__omegaGeoJSONRenderComplete !== true &&
                        Game.Map.countryGeoJSON && !Game.geojsonLayer &&
                        !loader.__worldLoadPromise) {
                        loader.loadWorldMap();
                    }
                }, 0);
            };
            if (loader.__worldLoadPromise && typeof loader.__worldLoadPromise.then === 'function') {
                loader.__worldLoadPromise.then(resumeCachedMap, resumeCachedMap);
            } else {
                resumeCachedMap();
            }
        } else if (Game.DataLoader && typeof Game.DataLoader.loadWorldMap === 'function') {
            const loader = Game.DataLoader;
            const pendingWorldLoad = loader.__worldLoadPromise;
            const abortedWorldController = this.__omegaWorldMapAbortController;
            const retryWorldMapAfterAbort = function () {
                if (Game.Map.__omegaMapUiActive === false || Game.__omegaGeoJSONRenderComplete === true) return;
                if (loader.__worldLoadPromise || Game.Map.__omegaWorldMapAbortController) return;

                // The request may have returned its GeoJSON while the map was hidden.
                // Reuse that payload and resume the existing feature cursor when available.
                if (Game.Map.countryGeoJSON || Game.__omegaGeoJSONPendingData) {
                    if (typeof Game.__omegaGeoJSONResumeRender === 'function') {
                        Game.__omegaGeoJSONResumeRender();
                        return;
                    }
                    if (!Game.geojsonLayer || Game.__omegaGeoJSONRenderComplete !== true) {
                        loader.loadAssets();
                    }
                    return;
                }

                // A map request aborted while a ministry was opening is settled before
                // its controller is cleared. Retry the full staged pipeline only after the
                // old map and startup promises have both released their single-flight locks.
                loader.loadAssets();
            };

            if (pendingWorldLoad && abortedWorldController?.signal?.aborted === true) {
                pendingWorldLoad.then(function () {
                    window.setTimeout(retryWorldMapAfterAbort, 0);
                }, function () {
                    window.setTimeout(retryWorldMapAfterAbort, 0);
                });
            } else {
                window.setTimeout(retryWorldMapAfterAbort, 0);
            }
        }
    }
    return true;
};

Game.Map.getCountryPolygonStyle = function(feature) {
    var props = feature && feature.properties || {};
    var geoName = props.ADMIN || props.name || props.NAME || "";
    if (/^(west bank|gaza|gaza strip)$/i.test(geoName)) geoName = "Palestine";
    var config = Game.findCountryConfig(geoName);
    var fill = config ? window.getCountryColor(config.name) : "#2c4235";
    var zoom = window.map && typeof window.map.getZoom === "function" ? window.map.getZoom() : 2.5;
    return {
        color:"#f4f8ff",
        weight:zoom >= 8 ? 2.1 : (zoom >= 5 ? 1.7 : 1.45),
        opacity:1,
        dashArray:null,
        fillColor:fill,
        fillOpacity:0.22
    };
};
Game.Map.refreshCountryPolygonStyles = function() {
    if (Game.Map.__omegaMapUiActive === false) {
        Game.Map.__omegaCountryStyleRefreshPending = true;
        return false;
    }
    var layer = Game.geojsonLayer;
    if (!layer || typeof layer.eachLayer !== "function") return false;
    layer.eachLayer(function (child) {
        if (!child || !child.feature || child === Game.selectedLayer || typeof child.setStyle !== "function") return;
        child.setStyle(Game.Map.getCountryPolygonStyle(child.feature));
    });
    if (Array.isArray(Game.countryLabels)) {
        Game.countryLabels.forEach(function (row) {
            if (!row || !row.feature || !row.config) return;
            var props = row.feature.properties || {};
            var config = Game.findCountryConfig(props.ADMIN || props.name || props.NAME || "");
            if (config) row.config = config;
        });
    }
    Game.Map.__omegaCountryStyleRefreshPending = false;
    if (Game.LabelSystem && typeof Game.LabelSystem.updateCountryLabels === "function") Game.LabelSystem.updateCountryLabels();
    return true;
};

Game.Map.renderGeoJSON = function(geoData) {
    const self = this;
    if (!geoData || typeof geoData !== 'object') return Game.geojsonLayer || null;
    this.countryGeoJSON = geoData;
    if (this.__omegaMapUiActive === false) {
        Game.__omegaGeoJSONPendingData = geoData;
        return Game.geojsonLayer || null;
    }
    if (Game.__omegaGeoJSONRenderComplete === true &&
        Game.__omegaGeoJSONSource === geoData && Game.geojsonLayer) {
        return Game.geojsonLayer;
    }
    if (Game.__omegaGeoJSONSource === geoData && Game.geojsonLayer &&
        Game.__omegaGeoJSONRenderComplete !== true && typeof Game.__omegaGeoJSONResumeRender === 'function') {
        Game.__omegaGeoJSONResumeRender();
        return Game.geojsonLayer;
    }
    const constrainedMapDevice = Game.DataLoader &&
        typeof Game.DataLoader.isConstrainedDevice === 'function' &&
        Game.DataLoader.isConstrainedDevice();
    const renderOptions = {
        // Simplify and stream country paths more gently on low-memory/mobile WebViews.
        smoothFactor: constrainedMapDevice ? 1.5 : 1.2,

        filter: function(feature) {
            var props = feature.properties || {};
            var geoName = (props.ADMIN || props.name || props.NAME || "").toLowerCase().trim();
            return geoName !== "northern cyprus" && geoName !== "somaliland" && geoName !== "somaliland region";
        },
        style: function(feature) { return self.getCountryPolygonStyle(feature); },
        onEachFeature: function(feature, layer) {
            var props = feature.properties || {};
            var geoName = props.ADMIN || props.name || props.NAME || "";
            if (geoName.toLowerCase() === "west bank" || geoName.toLowerCase() === "gaza" || geoName.toLowerCase() === "gaza strip") {
                geoName = "Palestine";
            }
            var config = Game.findCountryConfig(geoName);
            var displayName = config ? config.name : geoName;
            if (!displayName) return;

            var center;
            var normName = Game.normalizeName(displayName);
            if (self.visualCenters[normName]) {
                center = L.latLng(self.visualCenters[normName][0], self.visualCenters[normName][1]);
            } else if (config && config.lat && (config.lng || config.lng === 0)) {
                center = L.latLng(config.lat, config.lng);
            } else {
                center = layer.getBounds().getCenter();
            }

            if (displayName === "France" && center.lat < 35) { return; }

            var marker = L.marker(center, {
                icon: L.divIcon({ className: "country-label", html: `<div class="country-label-inner" style="transform: translate(-50%, -50%); white-space: nowrap;">${Game.getGameFriendlyName(displayName)}</div>`, iconSize: [0, 0] }),
                interactive: false
            });

            if (config) Game.countryLabels.push({ marker: marker, config: config, feature:feature });
            else Game.countryLabels.push({ marker: marker, config: { name: displayName, code: props.ISO_A2 || "", importance: 3, minZoom: 3.8, maxZoom: 9 }, feature:feature });

            layer.on({
                click: function(e) {
                    L.DomEvent.stopPropagation(e);
                    Game.selectCountryByName(displayName, e.target);
                }
            });
        }
    };

    // A shared Canvas renderer avoids hundreds of SVG path nodes and expensive
    // whole-map DOM/compositing work on constrained Android WebViews.
    if (typeof L.canvas === "function") {
        renderOptions.renderer = L.canvas({ padding: 0.5 });
    }

    // Keep only one canonical country layer. Repeated boot/render calls must not
    // leave duplicate world polygons competing for the same pointer events.
    const previousLayer = Game.geojsonLayer;
    const renderToken = (Number(Game.__omegaGeoJSONRenderToken) || 0) + 1;
    Game.__omegaGeoJSONRenderToken = renderToken;
    if (Game.__omegaGeoJSONRenderFrame !== null && Game.__omegaGeoJSONRenderFrame !== undefined &&
        typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(Game.__omegaGeoJSONRenderFrame);
    }
    Game.__omegaGeoJSONRenderFrame = null;
    if (previousLayer && this.map && typeof this.map.removeLayer === "function" &&
        (!this.map.hasLayer || this.map.hasLayer(previousLayer))) {
        this.map.removeLayer(previousLayer);
    }
    // Retire labels owned by the previous country layer as well, otherwise
    // a repeat render would re-add stale markers after the new layer finishes.
    if (Array.isArray(Game.countryLabels)) {
        Game.countryLabels.forEach(item => {
            if (item && item.marker && this.map && typeof this.map.removeLayer === "function" &&
                (!this.map.hasLayer || this.map.hasLayer(item.marker))) {
                this.map.removeLayer(item.marker);
            }
        });
        Game.countryLabels.length = 0;
    }

    // Build an empty Leaflet layer immediately so the rest of the game can
    // boot without waiting for every country polygon to be parsed and mounted.
    const layer = L.geoJSON(null, renderOptions);
    Game.geojsonLayer = layer;
    Game.__omegaGeoJSONSource = geoData;
    Game.__omegaGeoJSONRenderComplete = false;
    Game.__omegaGeoJSONRenderPaused = false;
    Game.__omegaGeoJSONRenderErrors = [];
    layer.addTo(this.map);

    const featureCollection = geoData && geoData.type === "FeatureCollection" &&
        Array.isArray(geoData.features) ? geoData.features : null;
    const featureCount = featureCollection ? featureCollection.length : 0;
    const recoverableFeatureErrorLimit = Math.max(3, Math.floor(featureCount * 0.05));
    const addFeatureSafely = function(feature, index) {
        try {
            layer.addData(feature);
            return true;
        } catch (error) {
            const props = feature && feature.properties || {};
            const name = props.ADMIN || props.name || props.NAME || ('feature ' + (index + 1));
            const message = String(error && error.message || error || 'Unknown feature error').slice(0, 140);
            const errors = Game.__omegaGeoJSONRenderErrors || (Game.__omegaGeoJSONRenderErrors = []);
            errors.push({ index:index, country:String(name), message:message });
            if (errors.length <= 3) console.warn('[OMEGA Map] Skipping malformed country geometry.', name, error);
            if (errors.length > recoverableFeatureErrorLimit) {
                const fatal = new Error('WORLD_FEATURE_RENDER_FAILURE_RATE: ' + errors.length +
                    ' country geometries failed; first error at ' + name + ': ' + message);
                fatal.code = 'WORLD_FEATURE_RENDER_FAILURE_RATE';
                throw fatal;
            }
            return false;
        }
    };
    const finishRender = function() {
        if (renderToken !== Game.__omegaGeoJSONRenderToken || Game.geojsonLayer !== layer ||
            self.__omegaMapUiActive === false) return;
        Game.__omegaGeoJSONRenderFrame = null;
        Game.__omegaGeoJSONRenderPaused = false;
        Game.__omegaGeoJSONRenderComplete = true;
        Game.__omegaGeoJSONResumeRender = null;
        const skippedGeometryCount = Array.isArray(Game.__omegaGeoJSONRenderErrors)
            ? Game.__omegaGeoJSONRenderErrors.length : 0;
        self.updateMapLoadingProgress(100,
            skippedGeometryCount
                ? 'World map ready; skipped ' + skippedGeometryCount + ' invalid country feature(s).'
                : 'World map ready',
            'complete');
        try {
            if (Game.Map.__omegaCountryStyleRefreshPending === true) Game.Map.refreshCountryPolygonStyles();
        } catch (styleError) { console.warn('[OMEGA Map] Late country styling refresh failed.', styleError); }
        try { Game.LabelSystem.updateCountryLabels(); }
        catch (labelError) { console.warn('[OMEGA Map] Country labels could not be finalized.', labelError); }
        try { self.renderOceanLabels(); }
        catch (oceanLabelError) { console.warn('[OMEGA Map] Ocean labels could not be finalized.', oceanLabelError); }
        // A geographic-region selection may have been applied while the
        // country features were still streaming in. Reapply it to the
        // now-complete layer so newly added polygons receive the same style.
        const regions = window.OMEGAGeographicRegionSystem;
        try {
            if (regions && typeof regions.getState === "function" && typeof regions.select === "function") {
                const selection = regions.getState()?.selection;
                if (selection?.kind && selection?.key) {
                    regions.select(selection.kind + ":" + selection.key);
                }
            }
        } catch (regionError) { console.warn('[OMEGA Map] Existing region selection could not be restored.', regionError); }
        if (Game.DataLoader && typeof Game.DataLoader.settleWorldMapRenderWaiters === 'function') {
            Game.DataLoader.settleWorldMapRenderWaiters(null, renderToken);
        }
        window.setTimeout(() => {
            if (renderToken !== Game.__omegaGeoJSONRenderToken || Game.geojsonLayer !== layer ||
                self.__omegaMapUiActive === false) return;
            try {
                if (typeof self.renderResourceDeposits === "function") self.renderResourceDeposits("NONE");
            } catch (resourceError) {
                console.warn('[OMEGA Map] Resource overlays could not be initialized after map render.', resourceError);
            }
        }, 200);
    };

    // Small/non-collection GeoJSON stays synchronous for API compatibility.
    // Large world collections are added in short frame-budgeted slices so map
    // construction cannot monopolize the browser's main thread.
    const CHUNK_THRESHOLD = 24;
    const MAX_FEATURES_PER_FRAME = constrainedMapDevice ? 2 : 10;
    const FRAME_BUDGET_MS = constrainedMapDevice ? 6 : 8;
    if (!featureCollection || featureCollection.length <= CHUNK_THRESHOLD ||
        typeof window.requestAnimationFrame !== "function") {
        if (featureCollection) {
            for (let index = 0; index < featureCollection.length; index++) {
                addFeatureSafely(featureCollection[index], index);
            }
        } else {
            layer.addData(geoData);
        }
        self.updateMapLoadingProgress(96, 'Finishing country boundaries', 'loading');
        finishRender();
        return layer;
    }

    let nextFeature = 0;
    const now = () => window.performance && typeof window.performance.now === "function"
        ? window.performance.now() : Date.now();
    let lastProgressAt = 0;
    const scheduleFeatureChunk = function() {
        if (renderToken !== Game.__omegaGeoJSONRenderToken || Game.geojsonLayer !== layer ||
            self.__omegaMapUiActive === false || Game.__omegaGeoJSONRenderFrame !== null) return;
        Game.__omegaGeoJSONRenderPaused = false;
        Game.__omegaGeoJSONRenderFrame = window.requestAnimationFrame(addFeatureChunk);
    };
    const addFeatureChunk = function() {
        Game.__omegaGeoJSONRenderFrame = null;
        if (renderToken !== Game.__omegaGeoJSONRenderToken || Game.geojsonLayer !== layer) return;
        if (self.__omegaMapUiActive === false) {
            Game.__omegaGeoJSONRenderPaused = true;
            return;
        }
        const startedAt = now();
        let added = 0;
        try {
            do {
                addFeatureSafely(featureCollection[nextFeature], nextFeature);
                nextFeature += 1;
                added += 1;
            } while (nextFeature < featureCollection.length &&
                added < MAX_FEATURES_PER_FRAME && now() - startedAt < FRAME_BUDGET_MS);
        } catch (error) {
            console.error('[OMEGA Map] Country boundary chunk failed.', error);
            self.handleWorldMapRenderFailure(error);
            return;
        }

        const fraction = nextFeature / Math.max(1, featureCollection.length);
        const skippedSoFar = Array.isArray(Game.__omegaGeoJSONRenderErrors)
            ? Game.__omegaGeoJSONRenderErrors.length : 0;
        const progressTime = now();
        if (nextFeature >= featureCollection.length || progressTime - lastProgressAt >= 100) {
            self.updateMapLoadingProgress(18 + fraction * 78,
                'Drawing country borders ' + Math.floor(fraction * 100) + '%' +
                    (skippedSoFar ? ' · skipped ' + skippedSoFar + ' invalid feature(s)' : ''),
                'loading');
            lastProgressAt = progressTime;
        }
        if (nextFeature < featureCollection.length) scheduleFeatureChunk();
        else finishRender();
    };
    Game.__omegaGeoJSONResumeRender = scheduleFeatureChunk;
    if (this.__omegaMapUiActive === false) {
        Game.__omegaGeoJSONRenderPaused = true;
    } else {
        scheduleFeatureChunk();
    }
    return layer;
}

Game.selectCountryByName = function(countryName, layerTarget) {
    if (!countryName) return;
    this.currentActiveCountry = countryName;

    if (layerTarget) {
        if (this.selectedLayer && this.geojsonLayer) this.geojsonLayer.resetStyle(this.selectedLayer);
        this.selectedLayer = layerTarget;
        this.selectedLayer.setStyle({ 
            color: "#ffd700", 
            opacity: 1.0, 
            weight: 2.5, 
            dashArray: null,
            fillColor: "#00e5ff", 
            fillOpacity: 0.35 
        });
    }

    if (this.Map) {
        this.Map.renderCountryHubs();
        const filterVal = this.Map.activeResourceFilter || 'COUNTRY';
        if (filterVal !== 'NONE') {
            this.Map.renderResourceDeposits(filterVal);
        }
    }

    if (typeof this.updateCountryInfoCard === 'function') {
        this.updateCountryInfoCard(countryName);
    }

    // Close drawers on country select
    if (typeof this.closeAllDrawers === 'function') {
        this.closeAllDrawers();
    }
};

Game.Map.toggleCommandHub = function(show, initialChapter = 1) {
    if (show) {
        if (window.CountryIOS) {
            const simulation = window.Omega && window.Omega.Simulation;
            const countryContext = Game.currentActiveCountry || Game.selectedCountryId || Game.activeCountry ||
                window.currentActiveCountry || window.CountryIOS.activeCountry || window.OmegaMinistryViewCountry ||
                (simulation && typeof simulation.getPlayerCountryId === 'function' ? simulation.getPlayerCountryId() : null) ||
                window.playerCountryId || window.playerCountry || 'USA';
            window.CountryIOS.open(countryContext, initialChapter);
        } else if (Game.dom.hubModal) {
            Game.dom.hubModal.style.display = 'flex';
        }
    } else {
        if (window.CountryIOS) {
            window.CountryIOS.close();
        } else if (Game.dom.hubModal) {
            Game.dom.hubModal.style.display = 'none';
        }
    }
};

Game.Map.openSelectedCountryDetails = function() {
    const activeCountry = Game.currentActiveCountry || window.currentActiveCountry || "BANGLADESH";
    if (window.CountryIOS) {
        window.CountryIOS.open(activeCountry, 1);
    } else if (typeof window.toggleCommandHub === 'function') {
        window.toggleCommandHub(true);
    } else {
        const card = document.getElementById('country-info-card');
        if (card) card.classList.add('active');
    }
};

Game.closeCountrySelectionBar = function() {
    const selBar = document.getElementById('country-selection-bar');
    if (selBar) {
        selBar.classList.add('hidden');
        selBar.style.display = 'none';
    }
    if (Game.geojsonLayer && Game.selectedLayer) {
        Game.geojsonLayer.resetStyle(Game.selectedLayer);
        Game.selectedLayer = null;
    }
};

Game.Map.selectedResourceChips = new Set();

Game.Map.toggleResourceChip = function(resId, isChecked) {
    if (!this.selectedResourceChips) this.selectedResourceChips = new Set();
    if (isChecked) {
        this.selectedResourceChips.add(resId.toLowerCase());
    } else {
        this.selectedResourceChips.delete(resId.toLowerCase());
    }
    const countEl = document.getElementById('selected-res-count');
    if (countEl) {
        countEl.innerText = `(${this.selectedResourceChips.size} Selected)`;
    }
    // Highlight preset buttons if multi-selected
    const btnCountry = document.getElementById('btn-preset-country');
    const btnAll = document.getElementById('btn-preset-all');
    if (btnCountry) btnCountry.style.borderColor = 'rgba(0,229,255,0.3)';
    if (btnAll) btnAll.style.borderColor = 'rgba(0,229,255,0.3)';
};

Game.Map.selectResourcePreset = function(preset) {
    if (!this.selectedResourceChips) this.selectedResourceChips = new Set();
    this.selectedResourceChips.clear();
    const countEl = document.getElementById('selected-res-count');
    if (countEl) countEl.innerText = '(0 Selected)';

    // Uncheck all chip checkboxes in grid
    const grid = document.getElementById('resource-chip-grid');
    if (grid) {
        const checkboxes = grid.querySelectorAll('input[type="checkbox"]');
        checkboxes.forEach(cb => cb.checked = false);
    }

    const btnCountry = document.getElementById('btn-preset-country');
    const btnAll = document.getElementById('btn-preset-all');
    const btnNone = document.getElementById('btn-preset-none');
    if (btnCountry) btnCountry.style.borderColor = (preset === 'COUNTRY') ? '#00e5ff' : 'rgba(0,229,255,0.3)';
    if (btnAll) btnAll.style.borderColor = (preset === 'ALL') ? '#00e5ff' : 'rgba(0,229,255,0.3)';

    this.applyResourceMapFilter(preset);
};

Game.Map.applyMultiResourceFilter = function() {
    if (!this.selectedResourceChips) this.selectedResourceChips = new Set();
    if (this.selectedResourceChips.size === 0) {
        this.applyResourceMapFilter('COUNTRY');
        return;
    }
    const filtersArray = Array.from(this.selectedResourceChips);
    this.applyResourceMapFilter(filtersArray);
};

// ==========================================
// CENTRAL RESOURCE MAP CONTROLLER & STATE
// ==========================================
Game.Map.resourceState = {
    enabled: false,              // true when resource mode active
    scope: "NATION",             // "NATION" or "WORLD"
    selectedResources: new Set(['crude_oil','natural_gas','coal','iron_ore','copper','gold','uranium','lithium','cobalt','rare_earth','bauxite','nickel','manganese','titanium','zinc','tin','potash','silver','diamond','semiconductor']),
    __omegaDefaultSelection: true,
};

Game.Map.resourceCatalog = [
    { id: 'crude_oil', name: 'Crude Oil', icon: 'OIL', color: '#c9a96e' },
    { id: 'natural_gas', name: 'Natural Gas', icon: 'NG', color: '#76b7d8' },
    { id: 'coal', name: 'Coal', icon: 'CO', color: '#8b98a8' },
    { id: 'iron_ore', name: 'Iron Ore & Steel', icon: 'Fe', color: '#b77b61' },
    { id: 'copper', name: 'Copper', icon: 'Cu', color: '#c68c68' },
    { id: 'gold', name: 'Gold', icon: 'Au', color: '#d0b46a' },
    { id: 'uranium', name: 'Uranium', icon: 'U', color: '#75b798' },
    { id: 'lithium', name: 'Lithium', icon: 'Li', color: '#9e9bc9' },
    { id: 'cobalt', name: 'Cobalt', icon: 'Co', color: '#79a6d8' },
    { id: 'rare_earth', name: 'Rare Earth', icon: 'RE', color: '#b39acb' },
    { id: 'bauxite', name: 'Bauxite / Aluminum', icon: 'Al', color: '#c58e69' },
    { id: 'nickel', name: 'Nickel', icon: 'Ni', color: '#8ab4a5' },
    { id: 'manganese', name: 'Manganese', icon: 'Mn', color: '#a6b3c2' },
    { id: 'titanium', name: 'Titanium', icon: 'Ti', color: '#b7c5d4' },
    { id: 'zinc', name: 'Zinc & Lead', icon: 'Zn', color: '#92a6b8' },
    { id: 'tin', name: 'Tin', icon: 'Sn', color: '#9daab8' },
    { id: 'potash', name: 'Potash & Salt', icon: 'K', color: '#b6b87a' },
    { id: 'silver', name: 'Silver & Platinum', icon: 'Ag', color: '#c4ccd4' },
    { id: 'diamond', name: 'Diamond & Gems', icon: 'DIA', color: '#9bc6d9' },
    { id: 'semiconductor', name: 'Silicon / Chips', icon: 'Si', color: '#a9a1d3' }
];

Game.Map.setResourceScope = function(scope) {
    const normalizedScope = String(scope || 'NATION').toUpperCase() === 'WORLD' ? 'WORLD' : 'NATION';
    this.resourceState.scope = normalizedScope;
    const btnNation = document.getElementById('btn-scope-nation');
    const btnWorld = document.getElementById('btn-scope-world');
    const scopeIndicator = document.getElementById('res-scope-target');
    if (btnNation) {
        btnNation.classList.toggle('active', normalizedScope === 'NATION');
        btnNation.setAttribute('aria-pressed', String(normalizedScope === 'NATION'));
    }
    if (btnWorld) {
        btnWorld.classList.toggle('active', normalizedScope === 'WORLD');
        btnWorld.setAttribute('aria-pressed', String(normalizedScope === 'WORLD'));
    }
    if (scopeIndicator) {
        const activeCountry = Game.currentActiveCountry || (window.CountryIOS && window.CountryIOS.activeCountry) || '';
        scopeIndicator.textContent = normalizedScope === 'WORLD'
            ? 'WORLDWIDE (ALL COUNTRIES)'
            : (activeCountry ? activeCountry.replace(/_/g, ' ').toUpperCase() + ' (SELECTED NATION)' : 'SELECT A COUNTRY FOR NATION SCOPE');
    }
    if (this.resourceState.enabled) this.renderResourceDeposits();
};

Game.Map.toggleResourceFilterMenu = function() {
    const box = document.getElementById('resource-filter-box');
    if (!box) return;
    const isHidden = box.classList.contains('hidden') || box.style.display === 'none';
    if (isHidden) {
        box.classList.remove('hidden');
        box.style.display = 'flex';
        this.renderResourceCheckboxesInPanel();
        this.setResourceScope(this.resourceState.scope || 'NATION');
    } else {
        box.classList.add('hidden');
        box.style.display = 'none';
    }
    if (window.updateGlobalBackButtonVisibility) {
        window.updateGlobalBackButtonVisibility();
    }
};

Game.Map.hideResourceFilterMenu = function() {
    const box = document.getElementById('resource-filter-box');
    if (box) {
        box.classList.add('hidden');
        box.style.display = 'none';
    }
    if (window.updateGlobalBackButtonVisibility) {
        window.updateGlobalBackButtonVisibility();
    }
};

Game.Map.renderResourceCheckboxesInPanel = function() {
    const grid = document.getElementById('resource-chip-grid');
    if (!grid) return;
    grid.innerHTML = '';

    this.resourceCatalog.forEach(item => {
        const isChecked = this.resourceState.selectedResources.has(item.id);
        const label = document.createElement('label');
        label.className = 'res-chip-item' + (isChecked ? ' selected' : '');
        label.style.setProperty('--ui-resource-color', item.color || '#76b7d8');
        label.innerHTML = `
            <input type="checkbox" value="${item.id}" ${isChecked ? 'checked' : ''} onchange="Game.Map.handleResourceCheckboxChange('${item.id}', this.checked, this.parentElement)">
            <span class="omega-resource-glyph" data-resource="${item.id}">${item.icon}</span>
            <span class="res-chip-name">${item.name}</span>
        `;
        grid.appendChild(label);
    });
};

Game.Map.handleResourceCheckboxChange = function(resId, isChecked, parentEl) {
    this.resourceState.__omegaDefaultSelection = false;
    if (isChecked) {
        this.resourceState.selectedResources.add(resId);
        if (parentEl) {
            parentEl.classList.add('selected');
        }
    } else {
        this.resourceState.selectedResources.delete(resId);
        if (parentEl) {
            parentEl.classList.remove('selected');
        }
    }
};

Game.Map.selectAllResourceTypes = function() {
    this.resourceState.__omegaDefaultSelection = false;
    this.resourceCatalog.forEach(item => this.resourceState.selectedResources.add(item.id));
    this.renderResourceCheckboxesInPanel();
};

Game.Map.deselectAllResourceTypes = function() {
    this.resourceState.__omegaDefaultSelection = false;
    this.resourceState.selectedResources.clear();
    this.renderResourceCheckboxesInPanel();
};

Game.Map.clearAndResetResourceMode = function() {
    this.resourceState.enabled = false;
    this.isResourceModeActive = false;
    this.activeResourceFilter = 'NONE';
    this.resourceState.selectedResources.clear();
    this.hideResourceFilterMenu();
    
    // Clear Layer
    if (this.resourceDepositsLayer) {
        this.resourceDepositsLayer.clearLayers();
    }

    // Toggle button visual off
    const btn = document.getElementById('btn-resource-mode');
    if (btn) {
        btn.classList.remove('active');
        btn.style.borderColor = '';
        btn.style.boxShadow = '';
        btn.style.background = '';
    }

    // Restore only the selected country's cities; never fall back to world-wide city markers.
    if (Game.currentActiveCountry && typeof this.renderCountryHubs === 'function') {
        this.renderCountryHubs();
    } else if (typeof this.renderGlobalCapitalHubs === 'function') {
        this.renderGlobalCapitalHubs();
    } else if (typeof this.renderCountryHubs === 'function') {
        this.renderCountryHubs();
    }
};

Game.Map.applyResourceFilterAndClose = function() {
    this.isResourceModeActive = true;
    this.resourceState.enabled = true;
    this.hideResourceFilterMenu();

    // Toggle button visual active
    const btn = document.getElementById('btn-resource-mode');
    if (btn) {
        btn.classList.add('active');
        btn.style.borderColor = '#00e5ff';
        btn.style.boxShadow = '0 0 15px rgba(0, 229, 255, 0.8)';
        btn.style.background = 'rgba(0, 229, 255, 0.3)';
    }

    this.renderResourceDeposits();
};

Game.Map.renderResourceDeposits = function() {
    this.map = this.map || window.map;
    if (!this.map) return;

    // Initialize SINGLE layer group if needed
    if (!this.resourceDepositsLayer) {
        this.resourceDepositsLayer = L.layerGroup().addTo(this.map);
    }

    // CRITICAL MANDATE 11: ONE LAYER ONLY. Always clear before adding new markers.
    this.resourceDepositsLayer.clearLayers();

    // The individual-site renderer is the canonical resource layer. Avoid rescanning
    // the legacy world-wide deposit array when that asynchronous country-scoped layer
    // is ready or still loading; the binding refresh hook will paint its bounded markers.
    const individualSiteBinding = window.OmegaIndividualResourceSiteBinding ||
        (window.Omega && window.Omega.IndividualResourceSiteBinding);
    if (this.resourceState && this.resourceState.enabled &&
        (individualSiteBinding || window.__OMEGA_RESOURCE_SITE_BINDING_INIT__)) {
        // The site binding may still be loading, but city markers must disappear
        // immediately when resource mode is activated, not after its first marker batch.
        if (this.hubsGroupLayer && typeof this.hubsGroupLayer.clearLayers === 'function') {
            this.hubsGroupLayer.clearLayers();
        }
        const summaryCountElem = document.getElementById('resource-summary-count');
        const activeCountry = Game.currentActiveCountry ||
            (window.CountryIOS && window.CountryIOS.activeCountry) || '';
        if (summaryCountElem) {
            summaryCountElem.textContent = !activeCountry && String(this.resourceState.scope || 'NATION') !== 'WORLD'
                ? 'Select a country'
                : (individualSiteBinding ? 'Country resource sites shown on map' : 'Preparing resource sites…');
        }
        return;
    }

    // Auto-populate all catalog resources if selectedResources is empty but enabled
    if (this.resourceState && this.resourceState.enabled && (!this.resourceState.selectedResources || this.resourceState.selectedResources.size === 0)) {
        if (Array.isArray(this.resourceCatalog)) {
            this.resourceState.selectedResources = new Set(this.resourceCatalog.map(r => r.id.toLowerCase()));
        }
    }

    // Check if mode is active or any resources selected
    if (!this.resourceState.enabled || this.resourceState.selectedResources.size === 0) {
        const summaryCountElem = document.getElementById('resource-summary-count');
        if (summaryCountElem) summaryCountElem.textContent = '0 deposits';
        return;
    }

    // Hide City Hubs when Resource Mode is Active
    if (this.hubsGroupLayer) {
        this.hubsGroupLayer.clearLayers();
    }

    const engine = window.ResourceMinistryEngine;
    const deposits = (engine && engine.deposits && engine.deposits.length > 0) ? engine.deposits : [];
    
    const normCountry = (c) => {
        if (!c) return '';
        let s = String(c).replace(/_/g, " ").toUpperCase().trim();
        const map = {
            'UNITED STATES OF AMERICA': 'USA', 'UNITED STATES': 'USA', 'AMERICA': 'USA',
            'IVORY COAST': "COTE D'IVOIRE", "CÔTE D'IVOIRE": "COTE D'IVOIRE",
            'DEMOCRATIC REPUBLIC OF THE CONGO': 'DR CONGO', 'CONGO (KINSHASA)': 'DR CONGO', 'CONGO': 'DR CONGO',
            'BANGLADESH': 'BANGLADESH', 'INDIA': 'INDIA', 'PAKISTAN': 'PAKISTAN', 'CHINA': 'CHINA', 'RUSSIA': 'RUSSIA'
        };
        return map[s] || s;
    };

    const activeCountryRaw = Game.currentActiveCountry || (window.CountryIOS && window.CountryIOS.activeCountry) || '';
    const activeCountryNorm = normCountry(activeCountryRaw);
    const scope = this.resourceState.scope || 'NATION';
    const selectedRes = this.resourceState.selectedResources;

    // Nation scope is strictly bound to an explicitly active country. Never silently
    // substitute Bangladesh or another country's deposits when nothing is selected.
    if (scope === 'NATION' && !activeCountryRaw) {
        const summaryCountElem = document.getElementById('resource-summary-count');
        if (summaryCountElem) summaryCountElem.textContent = 'Select a country';
        return;
    }

    // Deduplication & Safety Validation Loop
    const seenKeys = new Set();
    const matchingDeposits = [];

    deposits.forEach(dep => {
        // SAFETY GATE: Valid finite coordinates within earth lat/lng range
        const lat = Number(dep.lat);
        const lng = Number(dep.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
            return; // Skip invalid coordinates
        }

        const resId = (dep.resId || '').toLowerCase().trim();
        // Check if selected or tag matches
        const hasMatch = selectedRes.has(resId) || (Array.isArray(dep.resourceTags) && dep.resourceTags.some(t => selectedRes.has(String(t).toLowerCase())));
        if (!hasMatch && selectedRes.size > 0 && !selectedRes.has('all')) return; // Filtered out

        const cNorm = normCountry(dep.country || dep.countryCode || '');

        // Scope Filter: NATION vs WORLD
        if (scope === 'NATION') {
            const isMatch = (cNorm === activeCountryNorm) ||
                            (dep.countryCode && String(dep.countryCode).toUpperCase() === activeCountryNorm) ||
                            (cNorm.length > 3 && activeCountryNorm.length > 3 && (cNorm.includes(activeCountryNorm) || activeCountryNorm.includes(cNorm)));
            if (!isMatch) return;
        }

        // Deduplication Key
        const dedupKey = `${cNorm}|${resId}|${lat.toFixed(3)}|${lng.toFixed(3)}`;
        if (seenKeys.has(dedupKey)) return;
        seenKeys.add(dedupKey);

        matchingDeposits.push({ ...dep, lat, lng, resId });
    });

    const summaryCountElem = document.getElementById('resource-summary-count');
    if (summaryCountElem) {
        summaryCountElem.textContent = `${matchingDeposits.length} deposit${matchingDeposits.length === 1 ? '' : 's'}`;
    }

    // Exact Geographic Placement with micro-offset only for overlapping identical coordinates
    const coordMap = new Map();
    matchingDeposits.forEach((dep) => {
        const coordKey = `${dep.lat.toFixed(3)}_${dep.lng.toFixed(3)}`;
        if (!coordMap.has(coordKey)) {
            coordMap.set(coordKey, []);
        }
        coordMap.get(coordKey).push(dep);
    });

    // Render screen-space fixed markers with Leaflet divIcon
    coordMap.forEach((items) => {
        const total = items.length;
        items.forEach((dep, index) => {
            let renderLat = dep.lat;
            let renderLng = dep.lng;

            // Apply slight micro-separation ONLY if multiple deposits share the exact same coordinates
            if (total > 1) {
                const angle = index * (2 * Math.PI / total);
                const microOffset = 0.035; // micro-separation to allow clean clicking
                renderLat = dep.lat + microOffset * Math.sin(angle);
                renderLng = dep.lng + (microOffset * Math.cos(angle)) / Math.max(0.2, Math.cos(dep.lat * Math.PI / 180));
            }

            const catalogItem = (Array.isArray(this.resourceCatalog) ? this.resourceCatalog.find(r => r.id === dep.resId) : null) || { icon: 'ORE', color: '#9aabbe' };
            const icon = catalogItem.icon || 'ORE';
            const color = catalogItem.color || '#38bdf8';

            // Visual Yield Intensity Rating (Low/Medium/High/Massive)
            const depStr = `${dep.reserves || dep.reserve || ''} ${dep.name || ''} ${dep.status || ''}`.toUpperCase();
            let quantityTier = 'MEDIUM';
            if (depStr.includes('WORLD TOP') || depStr.includes('WORLD NO1') || depStr.includes('TOP EXPORTER') || depStr.includes('WORLD LEADER') || depStr.includes('SUPERGIANT') || depStr.includes('MASSIVE') || depStr.includes('TIER 1') || depStr.includes('TCF') || depStr.includes('1.8B') || depStr.includes('8.5B') || depStr.includes('2.4M')) {
                quantityTier = 'MASSIVE';
            } else if (depStr.includes('MAJOR') || depStr.includes('STRATEGIC') || depStr.includes('ACTIVE') || depStr.includes('890,000') || depStr.includes('650M') || depStr.includes('MILLION')) {
                quantityTier = 'HIGH';
            }

            let size = 26;
            let glowStyle = `0 0 8px ${color}`;
            let auraHtml = '';
            let badgeHtml = '';

            if (quantityTier === 'MASSIVE') {
                size = 28;
                glowStyle = `0 0 12px ${color}, 0 0 22px ${color}`;
                auraHtml = `<div style="position:absolute; inset:-5px; border-radius:50%; border:1.5px solid ${color}; animation: resMarkerPulse 1.8s infinite ease-in-out; pointer-events:none;"></div>`;
                badgeHtml = `<span style="position:absolute; top:-4px; right:-4px; background:#27384b; color:#e6edf5; font-size:7px; font-weight:800; line-height:1; width:12px; height:12px; border-radius:3px; display:flex; align-items:center; justify-content:center; box-shadow:none; z-index:10; border:1px solid #52677f;">M</span>`;
            } else if (quantityTier === 'HIGH') {
                size = 26;
                glowStyle = `0 0 10px ${color}`;
                auraHtml = `<div style="position:absolute; inset:-3px; border-radius:50%; border:1px solid ${color}; animation: resMarkerPulse 2.5s infinite ease-in-out; pointer-events:none;"></div>`;
                badgeHtml = `<span style="position:absolute; top:-3px; right:-3px; background:#27384b; color:#e6edf5; font-size:7px; font-weight:800; width:10px; height:10px; border-radius:3px; display:flex; align-items:center; justify-content:center; border:1px solid #52677f;">H</span>`;
            }

            const halfSize = Math.round(size / 2);

            const markerHtml = `
                <div title="${dep.name} (${dep.country}) - ${quantityTier} YIELD" style="
                    position: relative;
                    background: rgba(11, 19, 35, 0.95);
                    border: 1.5px solid ${color};
                    border-radius: 50%;
                    width: ${size}px;
                    height: ${size}px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    box-shadow: ${glowStyle};
                    font-size: 11px;
                    cursor: pointer;
                    transition: transform 0.2s ease;
                ">
                    ${auraHtml}
                    ${badgeHtml}
                    <span class="omega-resource-glyph omega-resource-glyph--map" data-resource="${dep.resId}" style="--ui-resource-color:${color}; z-index:2;">${icon}</span>
                </div>
            `;

            const customIcon = L.divIcon({
                html: markerHtml,
                className: 'resource-deposit-compact-icon',
                iconSize: [size, size],
                iconAnchor: [halfSize, halfSize]
            });

            const marker = L.marker([renderLat, renderLng], { icon: customIcon });

            const reservesText = dep.reserves || dep.reserve || 'Authoritative In-situ Sovereign Assessment';
            const popupContent = `
                <div style="font-family:'Segoe UI', sans-serif; color:#f8fafc; width:250px; padding:8px; background:rgba(15,23,42,0.95); border:1px solid ${color}; border-radius:8px;">
                    <div style="font-size:13px; font-weight:bold; color:${color}; border-bottom:1px solid rgba(0,229,255,0.3); padding-bottom:4px; margin-bottom:6px; display:flex; align-items:center; gap:6px;">
                        <span class="omega-resource-glyph omega-resource-glyph--popup" data-resource="${dep.resId}" style="--ui-resource-color:${color};">${icon}</span> <span>${(dep.name || '').toUpperCase()}</span>
                    </div>
                    <div style="font-size:11px; color:#cbd5e1; line-height:1.6; margin-bottom:8px;">
                        <div>🌍 Country: <strong style="color:#00e5ff;">${dep.country || dep.countryCode}</strong></div>
                        <div>⛏️ Commodity: <strong style="color:#facc15;">${(dep.resId || '').toUpperCase().replace(/_/g, ' ')}</strong></div>
                        <div>📊 Reserves: <strong style="color:#22c55e;">${reservesText}</strong></div>
                        <div>🏛️ Operator: <span style="color:#94a3b8;">${dep.operator || 'State Resource Authority'}</span></div>
                        <div>⚡ Status: <strong style="color:#a855f7;">${dep.status || 'Active Producing'}</strong></div>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:5px; margin-top:8px;">
                        <button onclick="if(window.ResourceMinistryEngine) window.ResourceMinistryEngine.executeDirective('expand_facility', '${dep.resId}');" style="padding:6px 10px; background:rgba(34,197,94,0.25); border:1px solid #22c55e; color:#22c55e; font-size:10px; font-weight:bold; border-radius:4px; cursor:pointer; text-align:center;">
                            🏭 EXPAND FACILITY CAPACITY (+25%)
                        </button>
                        <button onclick="if(window.ResourceMinistryEngine) window.ResourceMinistryEngine.executeDirective('survey', '${dep.resId}');" style="padding:6px 10px; background:rgba(234,179,8,0.25); border:1px solid #eab308; color:#eab308; font-size:10px; font-weight:bold; border-radius:4px; cursor:pointer; text-align:center;">
                            ⛏️ DISPATCH GEOLOGICAL SURVEY
                        </button>
                        <button onclick="if(window.ResourceMinistryEngine) window.ResourceMinistryEngine.openModal('${dep.country || dep.countryCode}', 'matrix');" style="padding:6px 10px; background:rgba(0,229,255,0.25); border:1px solid #00e5ff; color:#00e5ff; font-size:10px; font-weight:bold; border-radius:4px; cursor:pointer; text-align:center;">
                            💎 AUDIT PROVEN IN-SITU LEDGER
                        </button>
                    </div>
                </div>
            `;

            marker.bindPopup(popupContent, { className: 'dark-theme-popup' });
            this.resourceDepositsLayer.addLayer(marker);
        });
    });
};

Game.Map.toggleResourceOverlay = function() {
    this.map = this.map || window.map;
    const box = document.getElementById('resource-filter-box') || (Game.dom && Game.dom.resFilterBox);
    const relBox = document.getElementById('relation-filter-box') || (Game.dom && Game.dom.relFilterBox);
    const btn = document.getElementById('btn-resource-overlay') || (Game.dom && Game.dom.btnResOverlay);
    const relBtn = document.getElementById('btn-relation-overlay') || (Game.dom && Game.dom.btnRelOverlay);

    const isCurrentlyVisible = box && !box.classList.contains('hidden') && box.style.display !== 'none';

    if (isCurrentlyVisible) {
        if (box) {
            box.classList.add('hidden');
            box.style.display = 'none';
        }
        if (this.activeResourceFilter && this.activeResourceFilter !== 'NONE') {
            if (btn) btn.classList.add('active');
        } else {
            if (btn) btn.classList.remove('active');
        }
    } else {
        if (box) {
            box.classList.remove('hidden');
            box.style.display = 'flex';
        }
        if (relBox) {
            relBox.classList.add('hidden');
            relBox.style.display = 'none';
        }
        if (relBtn) relBtn.classList.remove('active');

        const activeFilter = this.activeResourceFilter || 'COUNTRY';
        this.renderResourceDeposits(activeFilter);
    }
};

Game.Map.applyResourceMapFilter = function(resourceType) {
    this.activeResourceFilter = resourceType;
    const btn = document.getElementById('btn-resource-overlay') || (Game.dom && Game.dom.btnResOverlay);
    const requested = Array.isArray(resourceType) ? resourceType : [resourceType];
    const normalizedIds = requested.map(value => String(value ?? '').trim().toLowerCase()
        .replace(/[\\s-]+/g, '_')).filter(Boolean);
    const isNone = normalizedIds.length > 0 && normalizedIds.every(value => value === 'none');
    const isAll = normalizedIds.includes('all');
    const isCountrySentinel = normalizedIds.length > 0 && normalizedIds.every(value => value === 'country');
    const aliasResourceId = value => {
        const id = String(value ?? '').trim().toLowerCase().replace(/[\\s-]+/g, '_');
        const compact = id.replace(/_/g, '');
        return ({
            oil: 'crude_oil', crudeoil: 'crude_oil', gas: 'natural_gas', naturalgas: 'natural_gas',
            ironore: 'iron_ore', rareearth: 'rare_earth'
        })[compact] || id;
    };
    const state = this.resourceState || (this.resourceState = {});
    if (!(state.selectedResources instanceof Set)) {
        state.selectedResources = new Set(Array.isArray(state.selectedResources) ? state.selectedResources : []);
    }
    const countrySelected = !!(Game.currentActiveCountry ||
        (window.CountryIOS && window.CountryIOS.activeCountry));
    // NATION is the safe default. WORLD remains available only when the player
    // explicitly selected it in the resource-scope control.
    const configuredScope = String(state.scope || 'NATION').toUpperCase();
    state.scope = countrySelected ? 'NATION' : (configuredScope === 'WORLD' ? 'WORLD' : 'NATION');

    if (isNone) {
        state.enabled = false;
        this.isResourceModeActive = false;
        if (btn) btn.classList.remove('active');
        if (this.resourceDepositsLayer) this.resourceDepositsLayer.clearLayers();
        if (this.renderCountryHubs) this.renderCountryHubs();
    } else {
        state.enabled = true;
        this.isResourceModeActive = true;
        if (isAll) {
            state.selectedResources = new Set((Array.isArray(this.resourceCatalog) ? this.resourceCatalog : [])
                .map(item => aliasResourceId(item.id)).filter(Boolean));
            state.selectedResources.add('all');
        } else if (!isCountrySentinel) {
            const ids = normalizedIds.filter(value => value !== 'none' && value !== 'country')
                .map(aliasResourceId);
            if (ids.length) state.selectedResources = new Set(ids);
        } else if (state.selectedResources.size === 0) {
            state.selectedResources = new Set((Array.isArray(this.resourceCatalog) ? this.resourceCatalog : [])
                .map(item => aliasResourceId(item.id)).filter(Boolean));
        }
        if (btn) btn.classList.add('active');
        if (this.renderResourceDeposits) {
            this.renderResourceDeposits(resourceType);
        }
    }

    // Auto-hide filter box after selection as requested by user
    const box = document.getElementById('resource-filter-box') || (Game.dom && Game.dom.resFilterBox);
    if (box) {
        box.classList.add('hidden');
        box.style.display = 'none';
    }

    if (!Game.geojsonLayer) return;
    if (isNone) { Game.geojsonLayer.resetStyle(); return; }

    Game.geojsonLayer.eachLayer(layer => {
        const props = layer.feature.properties || {};
        const normName = Game.getCountryId(props.ADMIN || props.name || props.NAME);
        const countryData = Game.locationsRegistry[normName];

        let hasResource = false;
        if (countryData) {
            if (countryData.economic) {
                hasResource = countryData.economic.some(h => 
                    (h.name && h.name.toLowerCase().includes(resourceType)) ||
                    (h.description && h.description.toLowerCase().includes(resourceType))
                );
            }
            if (!hasResource && countryData.secret) {
                hasResource = countryData.secret.some(h => 
                    (h.name && h.name.toLowerCase().includes(resourceType)) ||
                    (h.description && h.description.toLowerCase().includes(resourceType))
                );
            }
        }

        if (hasResource) layer.setStyle({ fillColor: '#ca8a04', fillOpacity: 0.85, color: '#f4f8ff', weight: 1.7, opacity: 1.0 });
        else layer.setStyle({ fillColor: '#0f172a', fillOpacity: 0.15, color: '#f4f8ff', weight: 1.45, opacity: 1.0 });
    });
};

Game.Map.toggleRelationOverlay = function() {
    if (Game.dom.relFilterBox.style.display === 'flex') {
        Game.dom.relFilterBox.style.display = 'none';
        Game.dom.btnRelOverlay.classList.remove('active');
        if (Game.geojsonLayer) Game.geojsonLayer.resetStyle();
    } else {
        Game.dom.relFilterBox.style.display = 'flex';
        Game.dom.resFilterBox.style.display = 'none';
        Game.dom.btnRelOverlay.classList.add('active');
        Game.dom.btnResOverlay.classList.remove('active');
    }
};

Game.Map.applyRelationsMapFilter = function(focusCountry) {
    if (!Game.geojsonLayer || !Game.state.relations[focusCountry]) return;
    if (focusCountry === "NONE") { Game.geojsonLayer.resetStyle(); return; }

    const relationsList = Game.state.relations[focusCountry];

    Game.geojsonLayer.eachLayer(layer => {
        const props = layer.feature.properties || {};
        const normName = Game.getCountryId(props.ADMIN || props.name || props.NAME);

        if (normName === focusCountry) {
            layer.setStyle({ fillColor: '#00e5ff', fillOpacity: 0.9, color: '#ffffff', weight: 2.0 });
            return;
        }

        const scoreData = relationsList[normName];
        let color = window.getCountryColor(normName); // নো-ডাটা দেশের জন্য ডিফল্ট ম্যাপ কালার রাখা হলো
        let opacity = 0.25; // নো-ডাটা দেশকে হালকা আবছা করে ব্লাক হোল হওয়া ঠেকানো হলো

        if (scoreData) {
            const score = scoreData.overall;
            opacity = 0.85;
            if (score > 60) color = '#22c55e'; // মিত্র (সবুজ)
            else if (score > 15) color = '#a3e635'; // বন্ধুত্বপূর্ণ (হা���কা সবুজ)
            else if (score < -60) color = '#ef4444'; // শত্রু (লাল)
            else if (score < -15) color = '#f97316'; // বৈরী (কমলা)
            else color = '#64748b'; // নিরপেক্ষ (স্লেট গ্রে)
        }
        layer.setStyle({ fillColor: color, fillOpacity: opacity, color: '#f4f8ff', weight: 1.45, opacity: 1.0 });
    });
};

Game.Map.isResourceModeActive = false;

Game.Map.toggleResourceMode = function() {
    this.isResourceModeActive = !this.isResourceModeActive;
    // Keep the legacy resource controller and individual-site marker layer synchronized.
    // The site layer reads resourceState.enabled; without this assignment the legacy layer
    // can appear while the individual mine/field markers remain disabled.
    if (this.resourceState) this.resourceState.enabled = this.isResourceModeActive;
    const btnMode = document.getElementById('btn-resource-mode') || document.getElementById('btn-resource-overlay');
    
    if (this.isResourceModeActive) {
        // Mode ON: Hide Cities, Show Resources
        if (this.hubsGroupLayer) {
            this.hubsGroupLayer.clearLayers();
        }
        if (btnMode) {
            btnMode.classList.add('active');
            btnMode.style.borderColor = '#00e5ff';
            btnMode.style.boxShadow = '0 0 15px rgba(0, 229, 255, 0.8)';
            btnMode.style.background = 'rgba(0, 229, 255, 0.3)';
        }

        // Determine Mode A (Country First) vs Mode B (Resource/Global First)
        let filterVal = 'ALL';
        if (Game.currentActiveCountry) {
            filterVal = 'COUNTRY';
        } else if (this.selectedResourceChips && this.selectedResourceChips.size > 0) {
            filterVal = Array.from(this.selectedResourceChips);
        }
        this.renderResourceDeposits(filterVal);
    } else {
        // Mode OFF: Hide Resources, Restore Cities
        if (this.resourceDepositsLayer) {
            this.resourceDepositsLayer.clearLayers();
        }
        if (btnMode) {
            btnMode.classList.remove('active');
            btnMode.style.borderColor = '';
            btnMode.style.boxShadow = '';
            btnMode.style.background = '';
        }
        // Restore only the chosen country's cities after resource mode closes.
        if (Game.currentActiveCountry && typeof this.renderCountryHubs === 'function') {
            this.renderCountryHubs();
        } else if (typeof this.renderGlobalCapitalHubs === 'function') {
            this.renderGlobalCapitalHubs();
        } else if (typeof this.renderCountryHubs === 'function') {
            this.renderCountryHubs();
        }
    }
};

Game.Map.toggleResourceFilterMenu = function() {
    const box = document.getElementById('resource-filter-box');
    if (!box) return;
    const isHidden = box.classList.contains('hidden') || box.style.display === 'none';
    if (isHidden) {
        box.classList.remove('hidden');
        box.style.display = 'flex';
    } else {
        box.classList.add('hidden');
        box.style.display = 'none';
    }
};

Game.Map.toggleMetricDropdown = function(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const drop = document.getElementById('map-metric-dropdown');
    if (!drop) return;
    const isHidden = drop.classList.contains('hidden') || drop.style.display === 'none';
    if (isHidden) {
        drop.classList.remove('hidden');
        drop.style.display = 'flex';

        // Sync quick stats inside dropdown from top status bar
        const cVal = document.getElementById('res-cash')?.textContent || '—';
        const pVal = document.getElementById('res-power')?.textContent || '—';
        const mVal = document.getElementById('res-manpower')?.textContent || '—';
        const eVal = document.getElementById('res-energy')?.textContent || '—';

        if (document.getElementById('dropdown-cash-val')) document.getElementById('dropdown-cash-val').textContent = cVal;
        if (document.getElementById('dropdown-power-val')) document.getElementById('dropdown-power-val').textContent = pVal;
        if (document.getElementById('dropdown-manpower-val')) document.getElementById('dropdown-manpower-val').textContent = mVal;
        if (document.getElementById('dropdown-energy-val')) document.getElementById('dropdown-energy-val').textContent = eVal;
    } else {
        drop.classList.add('hidden');
        drop.style.display = 'none';
    }
    if (window.updateGlobalBackButtonVisibility) {
        window.updateGlobalBackButtonVisibility();
    }
};

Game.Map.hideMetricDropdown = function() {
    const drop = document.getElementById('map-metric-dropdown');
    if (drop) {
        drop.classList.add('hidden');
        drop.style.display = 'none';
    }
    if (window.updateGlobalBackButtonVisibility) {
        window.updateGlobalBackButtonVisibility();
    }
};

// Global click-outside listener to dismiss top bar dropdown menu
document.addEventListener('click', function(e) {
    const metricDrop = document.getElementById('map-metric-dropdown');
    const metricTrigger = document.getElementById('top-bar-dropdown-trigger');
    const statusResources = document.querySelector('.status-resources');
    
    if (metricDrop && metricDrop.style.display !== 'none' && !metricDrop.classList.contains('hidden')) {
        if (!metricDrop.contains(e.target) && (!metricTrigger || !metricTrigger.contains(e.target)) && (!statusResources || !statusResources.contains(e.target))) {
            Game.Map.hideMetricDropdown();
        }
    }
});

Game.Map.activeMetric = 'NONE';

Game.Map.setMapMetric = function(metric) {
    this.activeMetric = metric;
    this.hideMetricDropdown();

    const labelEl = document.getElementById('active-metric-label');
    const legendEl = document.getElementById('map-metric-legend');
    const legendTitle = document.getElementById('legend-metric-title');
    const minValEl = document.getElementById('legend-min-val');
    const midValEl = document.getElementById('legend-mid-val');
    const maxValEl = document.getElementById('legend-max-val');

    if (metric === 'NONE' || !Game.geojsonLayer) {
        if (labelEl) labelEl.innerText = 'MAP METRIC: NONE';
        if (legendEl) { legendEl.classList.add('hidden'); legendEl.style.display = 'none'; }
        if (Game.geojsonLayer) Game.geojsonLayer.resetStyle();
        return;
    }

    const metricTitles = {
        'GDP': 'GLOBAL GDP DISTRIBUTION ($ USD)',
        'GDP_PER_CAPITA': 'GDP PER CAPITA ($/CAPITA)',
        'TREASURY': 'SOVEREIGN TREASURY RESERVES',
        'DEBT': 'NATIONAL DEBT TO GDP RATIO',
        'POPULATION': 'GLOBAL POPULATION DISTRIBUTION',
        'EMPLOYMENT': 'NATIONAL EMPLOYMENT RATE (%)',
        'RESOURCE_WEALTH': 'STRATEGIC RESOURCE WEALTH INDEX',
        'ENERGY': 'PRIMARY ENERGY GRID CAPACITY (GW)',
        'MILITARY': 'GLOBAL MILITARY POWER RATING',
        'STABILITY': 'GOVERNMENT STABILITY INDEX'
    };

    if (labelEl) labelEl.innerText = `MAP METRIC: ${metric.replace(/_/g, " ")}`;
    if (legendTitle) legendTitle.innerText = metricTitles[metric] || metric;
    if (legendEl) { legendEl.classList.remove('hidden'); legendEl.style.display = 'block'; }

    // Collect values for normalization
    const values = [];
    Game.geojsonLayer.eachLayer(layer => {
        const props = layer.feature.properties || {};
        const cName = props.ADMIN || props.name || props.NAME || '';
        const val = Game.Map.getCountryMetricValue(cName, metric);
        values.push(val);
    });

    const validVals = values.filter(v => typeof v === 'number' && !isNaN(v));
    const min = validVals.length > 0 ? Math.min(...validVals) : 0;
    const max = validVals.length > 0 ? Math.max(...validVals) : 100;
    const range = (max - min) || 1;

    const fmt = (v) => {
        if (v >= 1e12) return `$${(v/1e12).toFixed(1)}T`;
        if (v >= 1e9) return `$${(v/1e9).toFixed(1)}B`;
        if (v >= 1e6) return `${(v/1e6).toFixed(1)}M`;
        if (v >= 1e3) return `${(v/1e3).toFixed(0)}K`;
        return `${v.toFixed(0)}`;
    };

    if (minValEl) minValEl.innerText = fmt(min);
    if (midValEl) midValEl.innerText = fmt(min + range/2);
    if (maxValEl) maxValEl.innerText = fmt(max);

    Game.geojsonLayer.eachLayer(layer => {
        const props = layer.feature.properties || {};
        const cName = props.ADMIN || props.name || props.NAME || '';
        const val = Game.Map.getCountryMetricValue(cName, metric);
        const norm = Math.max(0, Math.min(1, (val - min) / range));

        // Color scale: slate -> blue -> green -> gold -> crimson
        let color = '#1e293b';
        if (norm > 0.8) color = '#ef4444';
        else if (norm > 0.6) color = '#eab308';
        else if (norm > 0.4) color = '#059669';
        else if (norm > 0.2) color = '#0284c7';
        else if (norm > 0.05) color = '#1d4ed8';

        layer.setStyle({
            fillColor: color,
            fillOpacity: 0.65,
            color: '#f4f8ff',
            weight: 1.45,
            opacity: 1.0
        });
    });
};

Game.Map.getCountryMetricValue = function(countryName, metric) {
    if (!countryName) return 0;
    const cId = Game.getCountryId ? Game.getCountryId(countryName) : countryName.toUpperCase();
    const econ = (Game.state && Game.state.economy && Game.state.economy[cId]) || {};
    const pop = (Game.state && Game.state.population && Game.state.population[cId]) || {};
    const loc = (Game.locationsRegistry && Game.locationsRegistry[cId]) || {};

    const gdp = econ.gdp || 50000000000;
    const popVal = pop.population_2015 || 15000000;

    switch (metric) {
        case 'GDP': return gdp;
        case 'GDP_PER_CAPITA': return gdp / (popVal || 1);
        case 'TREASURY': return econ.treasury || (gdp * 0.08);
        case 'DEBT': return (econ.debt || (gdp * 0.4)) / (gdp || 1);
        case 'POPULATION': return popVal;
        case 'EMPLOYMENT': return econ.employment_rate || 92;
        case 'RESOURCE_WEALTH': return (loc.resource_count || 5) * 1000 + (gdp * 0.001);
        case 'ENERGY': return econ.energy_capacity || 15;
        case 'MILITARY': return (econ.military_power || 65);
        case 'STABILITY': return (econ.stability || 75);
        default: return 0;
    }
};

// Bind Click Propagation Protections on Leaflet UI
if (typeof L !== 'undefined' && L.DomEvent) {
    const protectIds = [
        'top-status-bar', 'metric-selector-pill', 'map-metric-dropdown', 'map-metric-legend',
        'ui-right-controls', 'country-selection-bar', 'resource-filter-box', 'ui-bottom-navigation',
        'search-drawer', 'events-drawer', 'layers-drawer'
    ];
    setTimeout(() => {
        // Re-check Leaflet at callback time: the offline Android bundle can boot
        // before its optional interaction helpers are fully available.
        if (typeof L === 'undefined' || !L.DomEvent) return;
        protectIds.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            if (typeof L.DomEvent.disableClickPropagation === 'function') {
                L.DomEvent.disableClickPropagation(el);
            }
            if (typeof L.DomEvent.disableScrollPropagation === 'function') {
                L.DomEvent.disableScrollPropagation(el);
            }
        });
    }, 500);
}

Game.findCountryConfig = function(name) {
    if (!name) return null;
    return Game.countryLookup[Game.normalizeName(name)] || null;
};

window.loadGameCities = async function() {
    const files = ['cities.json'];
    Game.locationsRegistry = Game.locationsRegistry || {};
    
    try {
        const fetcher = window.fetchResilient || (async (f) => {
            const res = await fetch(f + '?v=' + Date.now());
            return res.ok ? await res.json() : null;
        });

        const results = await Promise.all(files.map(f => fetcher(f).catch(() => null)));
        
        results.forEach(data => {
            if (!data) return;
            let countriesArray = [];
            if (data.regions) {
                for (let reg in data.regions) { 
                    countriesArray = countriesArray.concat(data.regions[reg].countries || []); 
                }
            } else if (data.countries) {
                countriesArray = data.countries;
            } else {
                countriesArray = Array.isArray(data) ? data : Object.values(data);
            }
            countriesArray.forEach(c => { 
                if (c && c.name) {
                    Game.locationsRegistry[Game.getCountryId(c.name)] = c; 
                }
            });
        });
        console.log("Cities Database Sync Ready.");
    } catch (err) {
        console.warn("Cities Database Sync warning:", err);
    }

    try {
        if (Game.Map && typeof Game.Map.init === 'function') {
            Game.Map.init(); 
        }
    } catch (mErr) {
        console.error("Map init error:", mErr);
    }

    try {
        if (Game.DataLoader && typeof Game.DataLoader.loadAssets === 'function') {
            Game.DataLoader.loadAssets();
        }
    } catch (aErr) {
        console.error("DataLoader error:", aErr);
    }
};

// Map-only presentation functions are parked while the ministry shell owns the screen.
(function installMapUiRenderGuards() {
    if (Game.Map.__omegaUiRenderGuardsInstalled) return;
    Game.Map.__omegaUiRenderGuardsInstalled = true;
    ['renderCountryHubs', 'renderGlobalCapitalHubs', 'renderOceanLabels', 'renderResourceDeposits']
        .forEach(function (name) {
            const original = Game.Map[name];
            if (typeof original !== 'function' || original.__omegaSuspensionGuard) return;
            const wrapped = function () {
                if (Game.Map.__omegaMapUiActive === false) return null;
                return original.apply(this, arguments);
            };
            wrapped.__omegaSuspensionGuard = true;
            wrapped.__omegaOriginal = original;
            Game.Map[name] = wrapped;
        });
    if (Game.LabelSystem && typeof Game.LabelSystem.updateCountryLabels === 'function' &&
        !Game.LabelSystem.updateCountryLabels.__omegaSuspensionGuard) {
        const originalLabels = Game.LabelSystem.updateCountryLabels;
        const wrappedLabels = function () {
            if (Game.Map.__omegaMapUiActive === false) return;
            return originalLabels.apply(this, arguments);
        };
        wrappedLabels.__omegaSuspensionGuard = true;
        Game.LabelSystem.updateCountryLabels = wrappedLabels;
    }
})();
function safeAppEngineBootstrap() {
    if (window.map && Game.init && typeof window.loadGameCities === 'function') {
        window.loadGameCities();
    } else {
        setTimeout(safeAppEngineBootstrap, 100);
    }
}
safeAppEngineBootstrap();
