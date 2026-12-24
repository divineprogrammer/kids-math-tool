const assert = require('assert');
const mastery = require('../multiplication-mastery-engine.js');
const M = mastery.constants;

class MemoryStorage {
    constructor() {
        this.store = {};
    }
    getItem(key) {
        return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
    }
    setItem(key, value) {
        this.store[key] = value;
    }
}

class MockClock {
    constructor(startMs) {
        this.nowMs = startMs;
    }
    now() {
        return this.nowMs;
    }
    addDays(days) {
        this.nowMs += days * 24 * 60 * 60 * 1000;
    }
    addMinutes(minutes) {
        this.nowMs += minutes * 60 * 1000;
    }
}

function createHarness(seedRng) {
    const storage = new MemoryStorage();
    const clock = new MockClock(Date.UTC(2026, 0, 1, 10, 0, 0));
    const rng = seedRng || (() => 0.1);
    const engine = mastery.createEngine({
        storage,
        clock: () => clock.now(),
        rng
    });
    return { engine, clock, storage };
}

function runSmartAttempt(engine, profileId, sessionId, fact, answer, responseMs, now, options = {}) {
    return engine.recordAttempt(profileId, sessionId, {
        factKey: fact,
        answer,
        responseMs,
        now,
        inputMethod: options.inputMethod || 'keyboard',
        assisted: !!options.assisted,
        recognitionFailure: !!options.recognitionFailure
    });
}

function forceFactRecord(engine, profileId, key, patch) {
    const state = engine.exportState();
    Object.assign(state.profiles[profileId].facts[key], patch);
    engine.importState(state);
}

const tests = [];

tests.push(function slowCorrectNotMastered() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-a';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    const fact = '7x8';
    for (let i = 0; i < 6; i++) {
        runSmartAttempt(engine, profileId, sessionId, fact, 56, 6500, clock.now());
        clock.addDays(1);
    }
    const state = engine.exportState().profiles[profileId].facts[fact];
    assert.notStrictEqual(state.masteryState, 'mastered');
});

tests.push(function fluentAcrossDaysBecomesMastered() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-b';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    for (let day = 0; day < 3; day++) {
        runSmartAttempt(engine, profileId, sessionId, '7x8', 56, 1800, clock.now());
        runSmartAttempt(engine, profileId, sessionId, '8x7', 56, 1900, clock.now());
        if (day > 0) {
            runSmartAttempt(engine, profileId, sessionId, '7x8', 56, 2200, clock.now());
            runSmartAttempt(engine, profileId, sessionId, '8x7', 56, 2100, clock.now());
        }
        clock.addDays(1);
    }
    runSmartAttempt(engine, profileId, sessionId, '7x8', 56, 1500, clock.now());
    const state = engine.exportState().profiles[profileId].facts['7x8'];
    assert.strictEqual(state.masteryState, 'mastered');
});

tests.push(function repeatedSameSessionCannotMaster() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-c';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    runSmartAttempt(engine, profileId, sessionId, '8x7', 56, 1500, clock.now());
    for (let i = 0; i < 10; i++) {
        runSmartAttempt(engine, profileId, sessionId, '7x8', 56, 1600, clock.now());
    }
    const state = engine.exportState().profiles[profileId].facts['7x8'];
    assert.notStrictEqual(state.masteryState, 'mastered');
});

tests.push(function incorrectSchedulesReinforcement() {
    const { engine, clock } = createHarness(() => 0.4);
    const profileId = 'kid-d';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    const result = runSmartAttempt(engine, profileId, sessionId, '7x8', 54, 2500, clock.now());
    assert.strictEqual(result.correct, false);
    const active = engine.activeSessions[sessionId];
    assert.ok(active.pendingReinforcements.length > 0);
    const gap = active.pendingReinforcements[0].notBeforeQuestion - active.askedCount;
    assert.ok(gap >= 2 && gap <= 4);
});

tests.push(function weakFactsPrioritizedOverMastered() {
    const { engine, clock } = createHarness(() => 0.01);
    const profileId = 'kid-e';
    engine.ensureProfile(profileId);
    forceFactRecord(engine, profileId, '7x8', {
        masteryState: 'learning',
        highestMasteryState: 'learning',
        totalAttempts: 8,
        correctAttempts: 2,
        incorrectAttempts: 6,
        nextReviewAt: clock.now() - 24 * 60 * 60 * 1000,
        lastIncorrectAt: clock.now() - 1000
    });
    forceFactRecord(engine, profileId, '1x1', {
        masteryState: 'mastered',
        highestMasteryState: 'mastered',
        totalAttempts: 20,
        correctAttempts: 20,
        incorrectAttempts: 0,
        nextReviewAt: clock.now() + 30 * 24 * 60 * 60 * 1000
    });
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 10 });
    let weak = 0;
    let strong = 0;
    for (let i = 0; i < 40; i++) {
        const q = engine.nextQuestion(profileId, sessionId);
        if (!q) break;
        if (q.factKey === '7x8') weak++;
        if (q.factKey === '1x1') strong++;
        runSmartAttempt(engine, profileId, sessionId, q.factKey, q.answer, 2400, clock.now());
        clock.addMinutes(1);
    }
    assert.ok(weak > strong);
});

tests.push(function masteredReappearsWhenReviewDue() {
    const { engine, clock } = createHarness(() => 0.02);
    const profileId = 'kid-f';
    engine.ensureProfile(profileId);
    forceFactRecord(engine, profileId, '3x3', {
        masteryState: 'mastered',
        highestMasteryState: 'mastered',
        totalAttempts: 15,
        correctAttempts: 15,
        incorrectAttempts: 0,
        nextReviewAt: clock.now() - 1
    });
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    let seen = false;
    for (let i = 0; i < 25; i++) {
        const q = engine.nextQuestion(profileId, sessionId);
        if (!q) break;
        if (q.factKey === '3x3') {
            seen = true;
            break;
        }
        runSmartAttempt(engine, profileId, sessionId, q.factKey, q.answer, 2500, clock.now());
    }
    assert.ok(seen);
});

tests.push(function masteredCanRegressToNeedsReview() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-g';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    for (let day = 0; day < 3; day++) {
        runSmartAttempt(engine, profileId, sessionId, '6x7', 42, 1700, clock.now());
        runSmartAttempt(engine, profileId, sessionId, '7x6', 42, 1800, clock.now());
        runSmartAttempt(engine, profileId, sessionId, '6x7', 42, 1600, clock.now());
        clock.addDays(1);
    }
    runSmartAttempt(engine, profileId, sessionId, '6x7', 40, 2600, clock.now());
    const fact = engine.exportState().profiles[profileId].facts['6x7'];
    assert.strictEqual(fact.masteryState, 'needs_review');
});

tests.push(function assistedAnswersDontCountTowardMastery() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-h';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    runSmartAttempt(engine, profileId, sessionId, '4x6', 24, 1800, clock.now());
    for (let day = 0; day < 6; day++) {
        runSmartAttempt(engine, profileId, sessionId, '6x4', 24, 1700, clock.now(), { assisted: true });
        runSmartAttempt(engine, profileId, sessionId, '4x6', 24, 1700, clock.now(), { assisted: true });
        clock.addDays(1);
    }
    const fact = engine.exportState().profiles[profileId].facts['6x4'];
    assert.notStrictEqual(fact.masteryState, 'mastered');
});

tests.push(function commutativeSignalsSharedIndependentHistoryKept() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-i';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    runSmartAttempt(engine, profileId, sessionId, '7x8', 40, 2600, clock.now());
    const profile = engine.exportState().profiles[profileId];
    const canonical = profile.canonicalStats[M.canonicalFactKey(7, 8)];
    assert.strictEqual(canonical.incorrectAttempts, 1);
    assert.strictEqual(profile.facts['8x7'].totalAttempts, 0);
});

tests.push(function avoidExcessiveConsecutiveRepetition() {
    const { engine, clock } = createHarness(() => 0.01);
    const profileId = 'kid-j';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 10 });
    let lastCanonical = null;
    for (let i = 0; i < 30; i++) {
        const q = engine.nextQuestion(profileId, sessionId);
        if (!q) break;
        const canonical = M.canonicalFactKey(q.firstOperand, q.secondOperand);
        if (lastCanonical !== null) {
            assert.notStrictEqual(canonical, lastCanonical);
        }
        lastCanonical = canonical;
        runSmartAttempt(engine, profileId, sessionId, q.factKey, q.answer, 2200, clock.now());
    }
});

tests.push(function interruptedSessionDoesNotPenalize() {
    const { engine } = createHarness();
    const profileId = 'kid-k';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    engine.nextQuestion(profileId, sessionId);
    engine.endSession(profileId, sessionId, { interrupted: true });
    const fact = engine.exportState().profiles[profileId].facts['0x0'];
    assert.strictEqual(fact.totalAttempts, 0);
});

tests.push(function profilesRemainIndependent() {
    const { engine, clock } = createHarness();
    const sessionA = engine.startSession('kid-l1', { mode: 'smart_practice', level: 6 });
    runSmartAttempt(engine, 'kid-l1', sessionA, '9x9', 81, 1700, clock.now());
    engine.ensureProfile('kid-l2');
    const snapshot = engine.exportState().profiles;
    const profileA = snapshot['kid-l1'].facts['9x9'].totalAttempts;
    const profileB = snapshot['kid-l2'].facts['9x9'].totalAttempts;
    assert.strictEqual(profileA, 1);
    assert.strictEqual(profileB, 0);
});

tests.push(function statePersistsAcrossRestarts() {
    const storage = new MemoryStorage();
    const clock = new MockClock(Date.UTC(2026, 0, 1, 10, 0, 0));
    const engineA = mastery.createEngine({ storage, clock: () => clock.now(), rng: () => 0.1 });
    const session = engineA.startSession('kid-m', { mode: 'smart_practice', level: 6 });
    runSmartAttempt(engineA, 'kid-m', session, '5x5', 25, 1800, clock.now());

    const engineB = mastery.createEngine({ storage, clock: () => clock.now(), rng: () => 0.1 });
    const attempts = engineB.exportState().profiles['kid-m'].facts['5x5'].totalAttempts;
    assert.strictEqual(attempts, 1);
});

tests.push(function reviewScheduleTestWithControlledClock() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-n';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6 });
    runSmartAttempt(engine, profileId, sessionId, '3x4', 12, 1800, clock.now());
    const fact = engine.exportState().profiles[profileId].facts['3x4'];
    const dayMs = 24 * 60 * 60 * 1000;
    assert.strictEqual(Math.round((fact.nextReviewAt - clock.now()) / dayMs), 1);
});

tests.push(function voiceRecognitionFailureDoesNotAffectMastery() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-o';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6 });
    runSmartAttempt(engine, profileId, sessionId, '7x7', null, 0, clock.now(), { recognitionFailure: true, inputMethod: 'voice' });
    const fact = engine.exportState().profiles[profileId].facts['7x7'];
    assert.strictEqual(fact.totalAttempts, 0);
});

tests.push(function emptyAnswerIsRejectedWithoutAttempt() {
    const { engine, clock } = createHarness();
    const profileId = 'kid-p';
    const sessionId = engine.startSession(profileId, { mode: 'smart_practice', level: 6 });
    const result = runSmartAttempt(engine, profileId, sessionId, '7x8', null, 0, clock.now());
    const fact = engine.exportState().profiles[profileId].facts['7x8'];
    assert.strictEqual(result.counted, false);
    assert.strictEqual(result.invalidAnswer, true);
    assert.strictEqual(fact.totalAttempts, 0);
});

tests.push(function maxNewFactsDoesNotEndSessionPrematurely() {
    const { engine, clock } = createHarness(() => 0.02);
    const profileId = 'kid-q';
    const config = mastery.createDefaultConfig();
    config.session.maxNewFactsPerSession = 3;
    const customEngine = mastery.createEngine({
        storage: new MemoryStorage(),
        clock: () => clock.now(),
        rng: () => 0.02,
        config
    });
    const sessionId = customEngine.startSession(profileId, { mode: 'smart_practice', level: 6, durationMinutes: 5 });
    let asked = 0;
    for (let i = 0; i < 10; i++) {
        const q = customEngine.nextQuestion(profileId, sessionId);
        if (!q) break;
        asked++;
        runSmartAttempt(customEngine, profileId, sessionId, q.factKey, q.answer, 2400, clock.now());
        clock.addMinutes(1);
    }
    assert.ok(asked > 3);
});

tests.push(function targetedPracticeOverridesProgressionLevel() {
    const { engine } = createHarness(() => 0.15);
    const profileId = 'kid-r';
    const sessionId = engine.startSession(profileId, {
        mode: 'targeted_practice',
        level: 1,
        targeted: { kind: 'custom_facts', facts: ['9x9'] }
    });
    const q = engine.nextQuestion(profileId, sessionId);
    assert.ok(q);
    assert.strictEqual(q.factKey, '9x9');
});

tests.push(function noEligibleFactsProducesExplicitReason() {
    const { engine } = createHarness();
    const profileId = 'kid-s';
    const sessionId = engine.startSession(profileId, {
        mode: 'targeted_practice',
        level: 1,
        targeted: { kind: 'weak_only' }
    });
    const q = engine.nextQuestion(profileId, sessionId);
    assert.strictEqual(q, null);
    assert.strictEqual(engine.activeSessions[sessionId].lastEndReason, 'no_eligible_facts');
});

let passed = 0;
for (const test of tests) {
    try {
        test();
        passed++;
    } catch (error) {
        console.error(`FAIL: ${test.name}`);
        console.error(error.stack || error.message);
        process.exitCode = 1;
    }
}

if (process.exitCode !== 1) {
    console.log(`All tests passed (${passed}/${tests.length}).`);
}
