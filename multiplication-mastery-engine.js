(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory();
    } else {
        root.MultiplicationMasteryEngine = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    const MASTERED = 'mastered';
    const FLUENT = 'fluent';
    const DEVELOPING = 'developing';
    const LEARNING = 'learning';
    const NEW = 'new';
    const NEEDS_REVIEW = 'needs_review';

    const DEFAULT_CONFIG = {
        thresholdsMs: {
            instant: 2000,
            fluent: 3000,
            developing: 6000,
            touchPenalty: 250,
            voicePenalty: 500
        },
        mastery: {
            minFluentUnassisted: 5,
            minDistinctSuccessfulDays: 3,
            recentAttemptWindow: 10,
            minRecentAccuracy: 0.9,
            recentCorrectMedianMaxMs: 3000,
            noIncorrectWithinLastAttempts: 3,
            minPartnerFluentUnassisted: 1
        },
        reviewIntervalsDays: [0, 1, 3, 7, 14, 30, 60],
        progressionLevels: {
            1: [0, 1],
            2: [2, 5],
            3: [3, 4],
            4: [6, 9],
            5: [7, 8],
            6: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
        },
        session: {
            targetMinutes: 5,
            minQuestions: 12,
            maxQuestions: 60,
            maxNewFactsPerSession: 3,
            reinforcementGapMin: 2,
            reinforcementGapMax: 4,
            maxSameFactReinforcements: 3,
            composition: {
                weak: 0.4,
                review: 0.3,
                introduced: 0.2,
                mastered: 0.1
            }
        },
        weights: {
            base: 1,
            recentIncorrect: 4,
            historicalErrorRate: 3,
            slowRecall: 2,
            overdue: 2.5,
            stalePractice: 1.5,
            lowMastery: 2,
            commutativeSignal: 1.25
        }
    };

    function deepClone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function dateKeyLocal(timestampMs) {
        const date = new Date(timestampMs);
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function factKey(a, b) {
        return `${a}x${b}`;
    }

    function canonicalFactKey(a, b) {
        return a <= b ? factKey(a, b) : factKey(b, a);
    }

    function parseFactKey(key) {
        const [left, right] = key.split('x');
        return { a: Number(left), b: Number(right) };
    }

    function createFactRecord(a, b, now) {
        return {
            firstOperand: a,
            secondOperand: b,
            correctAnswer: a * b,
            totalAttempts: 0,
            correctAttempts: 0,
            incorrectAttempts: 0,
            correctnessHistory: [],
            responseTimeHistory: [],
            medianRecentCorrectMs: null,
            consecutiveCorrect: 0,
            consecutiveFluent: 0,
            distinctSuccessfulDays: [],
            hintUseCount: 0,
            lastPracticedAt: null,
            lastIncorrectAt: null,
            nextReviewAt: now,
            reviewIntervalIndex: 0,
            masteryState: NEW,
            highestMasteryState: NEW,
            introducedAt: null
        };
    }

    function arrayMedian(values) {
        if (!values.length) return null;
        const sorted = [...values].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        if (sorted.length % 2 === 0) {
            return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
        }
        return sorted[mid];
    }

    function chooseWeighted(items, weightFn, rng) {
        if (!items.length) return null;
        const weighted = items.map((item) => ({ item, weight: Math.max(0, weightFn(item)) }));
        const total = weighted.reduce((sum, item) => sum + item.weight, 0);
        if (total <= 0) {
            return weighted[Math.floor(rng() * weighted.length)].item;
        }
        let target = rng() * total;
        for (const entry of weighted) {
            target -= entry.weight;
            if (target <= 0) return entry.item;
        }
        return weighted[weighted.length - 1].item;
    }

    class InMemoryStorage {
        constructor() {
            this.map = {};
        }
        getItem(key) {
            return Object.prototype.hasOwnProperty.call(this.map, key) ? this.map[key] : null;
        }
        setItem(key, value) {
            this.map[key] = value;
        }
    }

    class MultiplicationMasteryEngine {
        constructor(options) {
            const opts = options || {};
            this.config = deepClone(opts.config || DEFAULT_CONFIG);
            this.rng = opts.rng || Math.random;
            this.clock = opts.clock || (() => Date.now());
            this.storageKey = opts.storageKey || 'multiplicationMastery.v1';
            this.storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : new InMemoryStorage());
            this.activeSessions = {};
            this.state = this._loadState();
        }

        _loadState() {
            const raw = this.storage.getItem(this.storageKey);
            if (!raw) {
                return { version: 1, profiles: {} };
            }
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== 'object' || !parsed.profiles) {
                    return { version: 1, profiles: {} };
                }
                return parsed;
            } catch (_error) {
                return { version: 1, profiles: {} };
            }
        }

        _saveState() {
            this.storage.setItem(this.storageKey, JSON.stringify(this.state));
        }

        ensureProfile(profileId) {
            if (!profileId) throw new Error('profileId is required');
            if (!this.state.profiles[profileId]) {
                const now = this.clock();
                const facts = {};
                for (let a = 0; a <= 9; a++) {
                    for (let b = 0; b <= 9; b++) {
                        facts[factKey(a, b)] = createFactRecord(a, b, now);
                    }
                }
                this.state.profiles[profileId] = {
                    createdAt: now,
                    updatedAt: now,
                    facts,
                    canonicalStats: {},
                    attemptHistory: [],
                    sessions: []
                };
                this._saveState();
            }
            return this.state.profiles[profileId];
        }

        classifyResponse(correct, responseMs, inputMethod, assisted) {
            if (!correct) return 'needs_reinforcement';
            if (assisted) return 'assisted_correct';
            let adjustedMs = responseMs;
            if (inputMethod === 'touch') adjustedMs += this.config.thresholdsMs.touchPenalty;
            if (inputMethod === 'voice') adjustedMs += this.config.thresholdsMs.voicePenalty;
            if (adjustedMs <= this.config.thresholdsMs.instant) return 'instant_recall';
            if (adjustedMs <= this.config.thresholdsMs.fluent) return 'fluent_recall';
            if (adjustedMs <= this.config.thresholdsMs.developing) return 'developing_recall';
            return 'slow_recall';
        }

        _currentLevelTables(level) {
            return this.config.progressionLevels[level] || this.config.progressionLevels[1];
        }

        _sessionTargetQuestions(minutes, profile) {
            const usedMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : this.config.session.targetMinutes;
            const recentAttemptCount = profile.attemptHistory.slice(-30).length;
            const recentTotalMs = profile.attemptHistory.slice(-30).reduce((sum, item) => sum + (item.responseMs || 7000), 0);
            const avgMs = recentAttemptCount ? Math.max(1500, Math.round(recentTotalMs / recentAttemptCount)) : 7000;
            const estimated = Math.round((usedMinutes * 60 * 1000) / avgMs);
            return Math.min(this.config.session.maxQuestions, Math.max(this.config.session.minQuestions, estimated));
        }

        startSession(profileId, options) {
            const profile = this.ensureProfile(profileId);
            const now = this.clock();
            const sessionOptions = options || {};
            const sessionId = `session-${now}-${Math.floor(this.rng() * 1e6)}`;
            const settings = {
                mode: sessionOptions.mode || 'smart_practice',
                level: sessionOptions.level || 1,
                overrideTables: Array.isArray(sessionOptions.overrideTables) ? [...new Set(sessionOptions.overrideTables)] : null,
                targeted: sessionOptions.targeted || null,
                durationMinutes: sessionOptions.durationMinutes || this.config.session.targetMinutes
            };
            const session = {
                id: sessionId,
                profileId,
                settings,
                startedAt: now,
                endedAt: null,
                targetQuestionCount: this._sessionTargetQuestions(settings.durationMinutes, profile),
                askedCount: 0,
                askedByCategory: { weak: 0, review: 0, introduced: 0, mastered: 0 },
                askedFactKeys: [],
                askedCanonicalKeys: [],
                pendingReinforcements: [],
                reinforcementCountByFact: {},
                introducedThisSession: {},
                introducedCanonicalThisSession: {},
                lastQuestion: null,
                interrupted: false,
                lastEndReason: null
            };
            this.activeSessions[sessionId] = session;
            profile.sessions.push({
                id: sessionId,
                mode: settings.mode,
                startedAt: now,
                endedAt: null,
                interrupted: false,
                questionsAnswered: 0
            });
            profile.updatedAt = now;
            this._saveState();
            return sessionId;
        }

        _isFactEligibleByMode(session, factRecord) {
            if (session.settings.mode === 'targeted_practice' && session.settings.targeted) {
                const targeted = session.settings.targeted;
                if (targeted.kind === 'table') {
                    return factRecord.firstOperand === targeted.value || factRecord.secondOperand === targeted.value;
                }
                if (targeted.kind === 'custom_facts') {
                    return Array.isArray(targeted.facts) && targeted.facts.includes(factKey(factRecord.firstOperand, factRecord.secondOperand));
                }
                if (targeted.kind === 'weak_only') {
                    return [LEARNING, DEVELOPING, NEEDS_REVIEW].includes(factRecord.masteryState);
                }
                if (targeted.kind === 'unmastered_only') {
                    return factRecord.masteryState !== MASTERED;
                }
            }
            return true;
        }

        _isFactIntroduced(session, factRecord) {
            if (session.settings.mode === 'targeted_practice' && session.settings.targeted) {
                return true;
            }
            const tables = session.settings.overrideTables && session.settings.overrideTables.length
                ? session.settings.overrideTables
                : this._currentLevelTables(session.settings.level);
            return tables.includes(factRecord.firstOperand) || tables.includes(factRecord.secondOperand) || session.settings.level === 6;
        }

        _factCategory(factRecord, now) {
            if (factRecord.masteryState === NEW || factRecord.totalAttempts < 3) return 'introduced';
            if (factRecord.nextReviewAt <= now) return 'review';
            if ([LEARNING, DEVELOPING, NEEDS_REVIEW].includes(factRecord.masteryState)) return 'weak';
            return 'mastered';
        }

        _computePriority(profile, factRecord, partnerRecord, now) {
            const w = this.config.weights;
            const attempts = factRecord.totalAttempts || 1;
            const errorRate = factRecord.incorrectAttempts / attempts;
            const recencyHours = factRecord.lastPracticedAt ? Math.max(0, (now - factRecord.lastPracticedAt) / (1000 * 60 * 60)) : 72;
            const overdueDays = factRecord.nextReviewAt ? Math.max(0, (now - factRecord.nextReviewAt) / (1000 * 60 * 60 * 24)) : 0;
            const recentIncorrectBoost = factRecord.lastIncorrectAt && (now - factRecord.lastIncorrectAt) < (1000 * 60 * 60 * 24) ? 1 : 0;
            const slowRecall = factRecord.medianRecentCorrectMs && factRecord.medianRecentCorrectMs > this.config.thresholdsMs.fluent ? 1 : 0;
            const lowMastery = [NEW, LEARNING, DEVELOPING, NEEDS_REVIEW].includes(factRecord.masteryState) ? 1 : 0;
            const canonical = profile.canonicalStats[canonicalFactKey(factRecord.firstOperand, factRecord.secondOperand)];
            const commutativeSignal = canonical && canonical.lastIncorrectAt && (now - canonical.lastIncorrectAt) < (1000 * 60 * 60 * 48) ? 1 : 0;
            return (
                w.base +
                (w.recentIncorrect * recentIncorrectBoost) +
                (w.historicalErrorRate * errorRate) +
                (w.slowRecall * slowRecall) +
                (w.overdue * overdueDays) +
                (w.stalePractice * Math.min(1, recencyHours / 48)) +
                (w.lowMastery * lowMastery) +
                (w.commutativeSignal * commutativeSignal) +
                (partnerRecord && partnerRecord.lastIncorrectAt ? 0.5 : 0)
            );
        }

        _eligibleFacts(profile, session, now) {
            const facts = [];
            for (let a = 0; a <= 9; a++) {
                for (let b = 0; b <= 9; b++) {
                    const key = factKey(a, b);
                    const fact = profile.facts[key];
                    if (!this._isFactIntroduced(session, fact)) continue;
                    if (!this._isFactEligibleByMode(session, fact)) continue;
                    facts.push(fact);
                }
            }
            const lastCanonical = session.askedCanonicalKeys[session.askedCanonicalKeys.length - 1];
            const filtered = facts.filter((fact) => canonicalFactKey(fact.firstOperand, fact.secondOperand) !== lastCanonical);
            return filtered.length ? filtered : facts;
        }

        _chooseCategory(candidates, session, now) {
            const available = { weak: 0, review: 0, introduced: 0, mastered: 0 };
            for (const item of candidates) {
                available[item.category]++;
            }
            const targets = this.config.session.composition;
            const asked = session.askedCount || 1;
            const deficits = {};
            Object.keys(targets).forEach((category) => {
                if (!available[category]) {
                    deficits[category] = -1;
                    return;
                }
                const actual = session.askedByCategory[category] / asked;
                deficits[category] = Math.max(0.01, targets[category] - actual + 0.05);
            });
            const categories = Object.keys(deficits).filter((category) => available[category] > 0);
            return chooseWeighted(categories, (category) => deficits[category], this.rng);
        }

        nextQuestion(profileId, sessionId) {
            const profile = this.ensureProfile(profileId);
            const session = this.activeSessions[sessionId];
            if (!session) return null;
            const now = this.clock();
            session.lastEndReason = null;
            const dueReinforcement = session.pendingReinforcements.find((item) => item.notBeforeQuestion <= session.askedCount);
            if (dueReinforcement) {
                const fact = profile.facts[dueReinforcement.factKey];
                if (fact) {
                    session.lastQuestion = {
                        factKey: dueReinforcement.factKey,
                        canonicalKey: canonicalFactKey(fact.firstOperand, fact.secondOperand),
                        category: 'weak',
                        askedAt: now
                    };
                    session.askedCount++;
                    session.askedFactKeys.push(dueReinforcement.factKey);
                    session.askedCanonicalKeys.push(session.lastQuestion.canonicalKey);
                    session.askedByCategory.weak++;
                    session.pendingReinforcements = session.pendingReinforcements.filter((item) => item !== dueReinforcement);
                    return {
                        sessionId,
                        factKey: dueReinforcement.factKey,
                        firstOperand: fact.firstOperand,
                        secondOperand: fact.secondOperand,
                        answer: fact.correctAnswer,
                        category: 'weak',
                        reinforcement: true
                    };
                }
            }

            if (session.askedCount >= session.targetQuestionCount && !session.pendingReinforcements.length) {
                session.lastEndReason = 'target_reached';
                return null;
            }

            const eligibleFacts = this._eligibleFacts(profile, session, now);
            if (!eligibleFacts.length) {
                session.lastEndReason = 'no_eligible_facts';
                return null;
            }

            const candidates = eligibleFacts
                .map((fact) => {
                    const key = factKey(fact.firstOperand, fact.secondOperand);
                    const partner = profile.facts[factKey(fact.secondOperand, fact.firstOperand)];
                    const category = this._factCategory(fact, now);
                    const canonical = canonicalFactKey(fact.firstOperand, fact.secondOperand);
                    const isBrandNewFact = fact.totalAttempts === 0;
                    const introducedCanonicals = Object.keys(session.introducedCanonicalThisSession).length;
                    if (
                        isBrandNewFact &&
                        !session.introducedCanonicalThisSession[canonical] &&
                        introducedCanonicals >= this.config.session.maxNewFactsPerSession
                    ) {
                        return null;
                    }
                    return {
                        key,
                        canonical,
                        fact,
                        partner,
                        category,
                        priority: this._computePriority(profile, fact, partner, now)
                    };
                })
                .filter(Boolean);

            if (!candidates.length) {
                session.lastEndReason = 'no_selectable_facts';
                return null;
            }

            const selectionPool = candidates;

            const category = this._chooseCategory(selectionPool, session, now);
            const categoryCandidates = selectionPool.filter((candidate) => candidate.category === category);
            const chosen = chooseWeighted(categoryCandidates.length ? categoryCandidates : selectionPool, (candidate) => candidate.priority, this.rng);
            if (!chosen) {
                session.lastEndReason = 'no_selectable_facts';
                return null;
            }

            session.lastQuestion = {
                factKey: chosen.key,
                canonicalKey: canonicalFactKey(chosen.fact.firstOperand, chosen.fact.secondOperand),
                category: chosen.category,
                askedAt: now
            };
            session.askedCount++;
            session.askedFactKeys.push(chosen.key);
            session.askedCanonicalKeys.push(session.lastQuestion.canonicalKey);
            session.askedByCategory[chosen.category]++;
            if (chosen.category === 'introduced') {
                session.introducedThisSession[chosen.key] = true;
                if (chosen.fact.totalAttempts === 0) {
                    session.introducedCanonicalThisSession[chosen.canonical] = true;
                }
            }

            return {
                sessionId,
                factKey: chosen.key,
                firstOperand: chosen.fact.firstOperand,
                secondOperand: chosen.fact.secondOperand,
                answer: chosen.fact.correctAnswer,
                category: chosen.category,
                reinforcement: false
            };
        }

        _recordCanonicalStats(profile, fact, now, correct) {
            const key = canonicalFactKey(fact.firstOperand, fact.secondOperand);
            const stats = profile.canonicalStats[key] || {
                totalAttempts: 0,
                correctAttempts: 0,
                incorrectAttempts: 0,
                lastIncorrectAt: null,
                lastCorrectAt: null
            };
            stats.totalAttempts++;
            if (correct) {
                stats.correctAttempts++;
                stats.lastCorrectAt = now;
            } else {
                stats.incorrectAttempts++;
                stats.lastIncorrectAt = now;
            }
            profile.canonicalStats[key] = stats;
        }

        _setHighestMasteryState(fact) {
            const order = [NEW, LEARNING, DEVELOPING, FLUENT, MASTERED];
            if (order.indexOf(fact.masteryState) > order.indexOf(fact.highestMasteryState)) {
                fact.highestMasteryState = fact.masteryState;
            }
        }

        _evaluateMasteryState(fact, partner) {
            if (fact.totalAttempts === 0) return NEW;
            const recentWindow = this.config.mastery.recentAttemptWindow;
            const recentAttempts = fact.correctnessHistory.slice(-recentWindow);
            const recentCorrect = recentAttempts.filter((item) => item.correct).length;
            const recentAccuracy = recentAttempts.length ? recentCorrect / recentAttempts.length : 0;
            const hasRecentIncorrect = fact.correctnessHistory.slice(-this.config.mastery.noIncorrectWithinLastAttempts).some((item) => !item.correct);
            const fluentCorrectCount = fact.correctnessHistory.filter((item) => item.correct && !item.assisted && (item.classification === 'instant_recall' || item.classification === 'fluent_recall')).length;
            const partnerFluentCount = partner.correctnessHistory.filter((item) => item.correct && !item.assisted && (item.classification === 'instant_recall' || item.classification === 'fluent_recall')).length;

            const meetsMasteredCriteria =
                fluentCorrectCount >= this.config.mastery.minFluentUnassisted &&
                fact.distinctSuccessfulDays.length >= this.config.mastery.minDistinctSuccessfulDays &&
                recentAccuracy >= this.config.mastery.minRecentAccuracy &&
                (fact.medianRecentCorrectMs || Infinity) <= this.config.mastery.recentCorrectMedianMaxMs &&
                !hasRecentIncorrect &&
                partnerFluentCount >= this.config.mastery.minPartnerFluentUnassisted;

            if (meetsMasteredCriteria) return MASTERED;

            if (fact.highestMasteryState === MASTERED && (recentAccuracy < 0.8 || hasRecentIncorrect)) return NEEDS_REVIEW;
            if (fact.highestMasteryState === FLUENT && (recentAccuracy < 0.75 || hasRecentIncorrect)) return NEEDS_REVIEW;

            if (recentAccuracy >= 0.85 && (fact.medianRecentCorrectMs || Infinity) <= this.config.thresholdsMs.fluent && fact.consecutiveFluent >= 2) {
                return FLUENT;
            }

            if (recentAccuracy >= 0.65) return DEVELOPING;
            return LEARNING;
        }

        _scheduleReview(fact, wasCorrect, classification, assisted, now) {
            const intervals = this.config.reviewIntervalsDays;
            if (!wasCorrect) {
                fact.reviewIntervalIndex = Math.max(1, Math.floor(fact.reviewIntervalIndex / 2));
            } else if (assisted) {
                fact.reviewIntervalIndex = Math.max(0, fact.reviewIntervalIndex - 1);
            } else if (classification === 'instant_recall' || classification === 'fluent_recall') {
                fact.reviewIntervalIndex = Math.min(intervals.length - 1, fact.reviewIntervalIndex + 1);
            } else if (classification === 'slow_recall') {
                fact.reviewIntervalIndex = Math.max(0, fact.reviewIntervalIndex - 1);
            }
            const days = intervals[fact.reviewIntervalIndex];
            fact.nextReviewAt = now + (days * 24 * 60 * 60 * 1000);
        }

        recordAttempt(profileId, sessionId, attemptInput) {
            const profile = this.ensureProfile(profileId);
            const session = this.activeSessions[sessionId];
            if (!session || !attemptInput || !attemptInput.factKey) return null;

            const now = Number.isFinite(attemptInput.now) ? attemptInput.now : this.clock();
            const fact = profile.facts[attemptInput.factKey];
            if (!fact) return null;
            const partner = profile.facts[factKey(fact.secondOperand, fact.firstOperand)];

            if (attemptInput.recognitionFailure) {
                profile.attemptHistory.push({
                    sessionId,
                    factKey: attemptInput.factKey,
                    canonicalKey: canonicalFactKey(fact.firstOperand, fact.secondOperand),
                    now,
                    responseMs: null,
                    counted: false,
                    recognitionFailure: true
                });
                profile.updatedAt = now;
                this._saveState();
                return { counted: false, recognitionFailure: true };
            }

            if (attemptInput.answer === null || attemptInput.answer === undefined || attemptInput.answer === '') {
                return { counted: false, invalidAnswer: true };
            }

            const correct = Number(attemptInput.answer) === fact.correctAnswer;
            const assisted = !!attemptInput.assisted;
            const responseMs = Math.max(0, Number(attemptInput.responseMs) || 0);
            const classification = this.classifyResponse(correct, responseMs, attemptInput.inputMethod || 'touch', assisted);
            const localDay = dateKeyLocal(now);

            fact.totalAttempts++;
            fact.lastPracticedAt = now;
            if (!fact.introducedAt) fact.introducedAt = now;
            if (assisted) fact.hintUseCount++;
            if (correct) {
                fact.correctAttempts++;
                fact.consecutiveCorrect++;
                const fluent = !assisted && (classification === 'instant_recall' || classification === 'fluent_recall');
                if (fluent) {
                    fact.consecutiveFluent++;
                    if (!fact.distinctSuccessfulDays.includes(localDay)) {
                        fact.distinctSuccessfulDays.push(localDay);
                    }
                } else {
                    fact.consecutiveFluent = 0;
                }
                if (!assisted) {
                    fact.responseTimeHistory.push(responseMs);
                    if (fact.responseTimeHistory.length > 50) fact.responseTimeHistory.shift();
                    fact.medianRecentCorrectMs = arrayMedian(fact.responseTimeHistory.slice(-10));
                }
            } else {
                fact.incorrectAttempts++;
                fact.consecutiveCorrect = 0;
                fact.consecutiveFluent = 0;
                fact.lastIncorrectAt = now;
            }

            fact.correctnessHistory.push({
                correct,
                assisted,
                responseMs,
                inputMethod: attemptInput.inputMethod || 'touch',
                classification,
                at: now
            });
            if (fact.correctnessHistory.length > 100) fact.correctnessHistory.shift();

            this._recordCanonicalStats(profile, fact, now, correct);
            this._scheduleReview(fact, correct, classification, assisted, now);
            fact.masteryState = this._evaluateMasteryState(fact, partner);
            this._setHighestMasteryState(fact);

            profile.attemptHistory.push({
                sessionId,
                factKey: attemptInput.factKey,
                canonicalKey: canonicalFactKey(fact.firstOperand, fact.secondOperand),
                now,
                responseMs,
                correct,
                assisted,
                classification,
                inputMethod: attemptInput.inputMethod || 'touch',
                counted: true
            });
            if (profile.attemptHistory.length > 3000) {
                profile.attemptHistory = profile.attemptHistory.slice(-3000);
            }

            if (!correct) {
                const reinforcementCount = session.reinforcementCountByFact[attemptInput.factKey] || 0;
                if (reinforcementCount < this.config.session.maxSameFactReinforcements) {
                    const gap = this.config.session.reinforcementGapMin + Math.floor(this.rng() * (this.config.session.reinforcementGapMax - this.config.session.reinforcementGapMin + 1));
                    session.pendingReinforcements.push({
                        factKey: attemptInput.factKey,
                        notBeforeQuestion: session.askedCount + gap
                    });
                    session.reinforcementCountByFact[attemptInput.factKey] = reinforcementCount + 1;
                }
            }

            profile.updatedAt = now;
            this._saveState();
            return {
                counted: true,
                correct,
                classification,
                masteryState: fact.masteryState,
                nextReviewAt: fact.nextReviewAt,
                correctAnswer: fact.correctAnswer
            };
        }

        endSession(profileId, sessionId, options) {
            const profile = this.ensureProfile(profileId);
            const session = this.activeSessions[sessionId];
            if (!session) return;
            const now = this.clock();
            session.endedAt = now;
            session.interrupted = !!(options && options.interrupted);
            const summary = profile.sessions.find((item) => item.id === sessionId);
            if (summary) {
                summary.endedAt = now;
                summary.interrupted = session.interrupted;
                summary.questionsAnswered = session.askedCount;
            }
            delete this.activeSessions[sessionId];
            profile.updatedAt = now;
            this._saveState();
        }

        getDashboard(profileId) {
            const profile = this.ensureProfile(profileId);
            const cells = [];
            let mastered = 0;
            let fluent = 0;
            for (let a = 0; a <= 9; a++) {
                for (let b = 0; b <= 9; b++) {
                    const record = profile.facts[factKey(a, b)];
                    if (record.masteryState === MASTERED) mastered++;
                    if (record.masteryState === FLUENT || record.masteryState === MASTERED) fluent++;
                    const recent = record.correctnessHistory.slice(-10);
                    const recentAccuracy = recent.length ? (recent.filter((item) => item.correct).length / recent.length) : 0;
                    cells.push({
                        factKey: factKey(a, b),
                        firstOperand: a,
                        secondOperand: b,
                        masteryState: record.masteryState,
                        attempts: record.totalAttempts,
                        recentAccuracy,
                        medianRecentCorrectMs: record.medianRecentCorrectMs,
                        nextReviewAt: record.nextReviewAt
                    });
                }
            }
            return {
                masteredPercentage: mastered / 100,
                fluentPercentage: fluent / 100,
                cells
            };
        }

        getParentAnalytics(profileId, nowInput) {
            const profile = this.ensureProfile(profileId);
            const now = Number.isFinite(nowInput) ? nowInput : this.clock();
            const allCounted = profile.attemptHistory.filter((item) => item.counted);
            const accuracy = allCounted.length ? allCounted.filter((item) => item.correct).length / allCounted.length : 0;
            const medianResponse = arrayMedian(allCounted.filter((item) => item.correct).map((item) => item.responseMs).filter(Number.isFinite));
            const since7 = now - (7 * 24 * 60 * 60 * 1000);
            const since30 = now - (30 * 24 * 60 * 60 * 1000);
            const attempts7 = allCounted.filter((item) => item.now >= since7);
            const attempts30 = allCounted.filter((item) => item.now >= since30);
            const weakest = Object.values(profile.facts)
                .filter((record) => record.totalAttempts > 0)
                .map((record) => ({
                    factKey: factKey(record.firstOperand, record.secondOperand),
                    score: (record.incorrectAttempts / Math.max(1, record.totalAttempts)) + ((record.medianRecentCorrectMs || 0) / 10000),
                    masteryState: record.masteryState
                }))
                .sort((a, b) => b.score - a.score)
                .slice(0, 8);

            const byTable = {};
            for (let n = 0; n <= 9; n++) {
                const facts = Object.values(profile.facts).filter((record) => record.firstOperand === n || record.secondOperand === n);
                const masteredCount = facts.filter((record) => record.masteryState === MASTERED).length;
                byTable[n] = {
                    masteredPercentage: masteredCount / facts.length,
                    averageAccuracy: facts.reduce((sum, record) => sum + (record.correctAttempts / Math.max(1, record.totalAttempts || 1)), 0) / facts.length
                };
            }

            return {
                overallAccuracy: accuracy,
                medianResponseMs: medianResponse,
                attemptsLast7Days: attempts7.length,
                attemptsLast30Days: attempts30.length,
                weakestFacts: weakest,
                byTable,
                factsNeedingReview: Object.values(profile.facts).filter((record) => record.masteryState === NEEDS_REVIEW).length
            };
        }

        exportState() {
            return deepClone(this.state);
        }

        importState(nextState) {
            this.state = deepClone(nextState);
            this._saveState();
        }
    }

    function createEngine(options) {
        return new MultiplicationMasteryEngine(options);
    }

    return {
        createEngine,
        createDefaultConfig: () => deepClone(DEFAULT_CONFIG),
        constants: {
            MASTERED,
            FLUENT,
            DEVELOPING,
            LEARNING,
            NEW,
            NEEDS_REVIEW,
            factKey,
            canonicalFactKey,
            parseFactKey,
            dateKeyLocal
        }
    };
}));
