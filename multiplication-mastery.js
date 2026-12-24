(function () {
    if (typeof window === 'undefined' || !window.MultiplicationMasteryEngine) return;

    const engine = window.MultiplicationMasteryEngine.createEngine();
    const M = window.MultiplicationMasteryEngine.constants;

    const screens = {
        setup: document.getElementById('setupScreen'),
        masterySetup: document.getElementById('masterySetupScreen'),
        masteryPractice: document.getElementById('masteryPracticeScreen'),
        masteryResult: document.getElementById('masteryResultScreen'),
        masteryDashboard: document.getElementById('masteryDashboardScreen')
    };

    const ui = {
        openMasteryBtn: document.getElementById('openMasteryBtn'),
        backFromMasterySetupBtn: document.getElementById('backFromMasterySetupBtn'),
        openMasteryDashboardBtn: document.getElementById('openMasteryDashboardBtn'),
        startMasteryBtn: document.getElementById('startMasteryBtn'),
        masterySetupError: document.getElementById('masterySetupError'),
        masteryProfileName: document.getElementById('masteryProfileName'),
        masteryMode: document.getElementById('masteryMode'),
        masteryLevel: document.getElementById('masteryLevel'),
        masteryDuration: document.getElementById('masteryDuration'),
        masteryOverrideTablesCheck: document.getElementById('masteryOverrideTablesCheck'),
        masteryTableSelector: document.getElementById('masteryTableSelector'),
        masteryTargetedCard: document.getElementById('masteryTargetedCard'),
        masteryTargetedType: document.getElementById('masteryTargetedType'),
        masteryTargetedTableWrap: document.getElementById('masteryTargetedTableWrap'),
        masteryTargetedCustomWrap: document.getElementById('masteryTargetedCustomWrap'),
        masteryTargetedTable: document.getElementById('masteryTargetedTable'),
        masteryTargetedFacts: document.getElementById('masteryTargetedFacts'),
        masteryQuestionNum: document.getElementById('masteryQuestionNum'),
        masteryQuestionTotal: document.getElementById('masteryQuestionTotal'),
        masteryProgressBar: document.getElementById('masteryProgressBar'),
        masterySessionBadge: document.getElementById('masterySessionBadge'),
        masteryExpression: document.getElementById('masteryExpression'),
        masteryAnswerValue: document.getElementById('masteryAnswerValue'),
        masteryFeedback: document.getElementById('masteryFeedback'),
        masteryTeachingHint: document.getElementById('masteryTeachingHint'),
        masteryHintBtn: document.getElementById('masteryHintBtn'),
        masteryVoiceBtn: document.getElementById('masteryVoiceBtn'),
        masteryPauseBtn: document.getElementById('masteryPauseBtn'),
        masteryResumeBtn: document.getElementById('masteryResumeBtn'),
        masteryEndSessionBtn: document.getElementById('masteryEndSessionBtn'),
        masteryClearBtn: document.getElementById('masteryClearBtn'),
        masteryBackspaceBtn: document.getElementById('masteryBackspaceBtn'),
        masterySubmitBtn: document.getElementById('masterySubmitBtn'),
        masteryNumButtons: Array.from(document.querySelectorAll('.mastery-num-button')),
        masteryResultAnswered: document.getElementById('masteryResultAnswered'),
        masteryResultAccuracy: document.getElementById('masteryResultAccuracy'),
        masteryResultMedianTime: document.getElementById('masteryResultMedianTime'),
        masteryResultMessage: document.getElementById('masteryResultMessage'),
        masteryPracticeAgainBtn: document.getElementById('masteryPracticeAgainBtn'),
        masteryDashboardFromResultBtn: document.getElementById('masteryDashboardFromResultBtn'),
        masteryBackToSetupBtn: document.getElementById('masteryBackToSetupBtn'),
        masteryGrid: document.getElementById('masteryGrid'),
        masteryCellDetail: document.getElementById('masteryCellDetail'),
        masteryDashboardSummary: document.getElementById('masteryDashboardSummary'),
        masteryParentAnalytics: document.getElementById('masteryParentAnalytics'),
        masteryStartSmartFromDashboardBtn: document.getElementById('masteryStartSmartFromDashboardBtn'),
        masteryBackToSetupFromDashboardBtn: document.getElementById('masteryBackToSetupFromDashboardBtn')
    };

    const state = {
        profileId: 'default-student',
        sessionId: null,
        mode: 'smart_practice',
        currentQuestion: null,
        answer: '',
        questionStartedAt: 0,
        pausedStartedAt: null,
        pausedDurationMs: 0,
        sessionPaused: false,
        questionLocked: false,
        sessionStats: [],
        voiceRecognizer: null,
        sessionEndReason: null
    };

    const LAST_PROFILE_KEY = 'multiplicationMastery.lastProfile';

    const modeNames = {
        smart_practice: 'Smart',
        rapid_recall: 'Rapid',
        learn_mode: 'Learn',
        targeted_practice: 'Targeted'
    };

    const feedbackByClassification = {
        instant_recall: 'Amazing! That was instant recall.',
        fluent_recall: 'Great recall speed!',
        developing_recall: 'Nice work! Let’s make it even faster.',
        slow_recall: 'Correct! Keep practicing for quicker recall.',
        needs_reinforcement: 'Good try — let’s reinforce this fact.',
        assisted_correct: 'Nice! Try the next one without a hint.'
    };

    function showScreen(screenElement) {
        document.querySelectorAll('.screen').forEach((item) => item.classList.remove('active'));
        if (screenElement) screenElement.classList.add('active');
    }

    function setSetupError(message) {
        ui.masterySetupError.textContent = message || '';
        ui.masterySetupError.classList.toggle('show', !!message);
    }

    function saveLastProfile(profileId) {
        try {
            localStorage.setItem(LAST_PROFILE_KEY, profileId);
        } catch (_error) {
            // Ignore storage errors.
        }
    }

    function loadLastProfile() {
        try {
            return localStorage.getItem(LAST_PROFILE_KEY) || 'default-student';
        } catch (_error) {
            return 'default-student';
        }
    }

    function normalizeProfileName(value) {
        const cleaned = (value || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/--+/g, '-');
        return cleaned || 'default-student';
    }

    function parseCustomFacts(input) {
        return (input || '')
            .split(',')
            .map((item) => item.trim().toLowerCase())
            .filter(Boolean)
            .map((item) => {
                const match = item.match(/^([0-9])x([0-9])$/);
                if (!match) return null;
                return `${match[1]}x${match[2]}`;
            })
            .filter(Boolean);
    }

    function currentSetupOptions() {
        const mode = ui.masteryMode.value;
        const level = Number(ui.masteryLevel.value);
        const durationMinutes = Math.max(1, Math.min(30, Number(ui.masteryDuration.value) || 5));
        const overrideTables = ui.masteryOverrideTablesCheck.checked
            ? Array.from(ui.masteryTableSelector.querySelectorAll('input[type="checkbox"]:checked')).map((item) => Number(item.value))
            : null;

        let targeted = null;
        if (mode === 'targeted_practice') {
            const kind = ui.masteryTargetedType.value;
            if (kind === 'table') {
                targeted = { kind, value: Math.max(0, Math.min(9, Number(ui.masteryTargetedTable.value) || 0)) };
            } else if (kind === 'custom_facts') {
                targeted = { kind, facts: parseCustomFacts(ui.masteryTargetedFacts.value) };
            } else {
                targeted = { kind };
            }
        }

        return {
            mode,
            level,
            durationMinutes,
            overrideTables,
            targeted
        };
    }

    function validateSetupOptions(options) {
        if (ui.masteryOverrideTablesCheck.checked && (!options.overrideTables || !options.overrideTables.length)) {
            return 'Select at least one table in parent overrides.';
        }
        if (options.mode === 'targeted_practice' && options.targeted && options.targeted.kind === 'custom_facts' && !options.targeted.facts.length) {
            return 'Add at least one custom fact (example: 7x8,8x7).';
        }
        return null;
    }

    function updateModeDependentControls() {
        const isTargeted = ui.masteryMode.value === 'targeted_practice';
        ui.masteryTargetedCard.classList.toggle('hidden', !isTargeted);
        const kind = ui.masteryTargetedType.value;
        ui.masteryTargetedTableWrap.classList.toggle('hidden', kind !== 'table');
        ui.masteryTargetedCustomWrap.classList.toggle('hidden', kind !== 'custom_facts');
    }

    function updateAnswerDisplay() {
        ui.masteryAnswerValue.textContent = state.answer || '_';
    }

    function updateQuestionProgress(questionIndex, targetQuestionCount) {
        ui.masteryQuestionNum.textContent = String(questionIndex);
        ui.masteryQuestionTotal.textContent = String(targetQuestionCount);
        const width = targetQuestionCount > 0 ? Math.min(100, Math.round((questionIndex - 1) / targetQuestionCount * 100)) : 0;
        ui.masteryProgressBar.style.width = `${width}%`;
    }

    function suggestionHint(question) {
        const a = question.firstOperand;
        const b = question.secondOperand;
        const big = Math.max(a, b);
        const small = Math.min(a, b);
        const half = Math.floor(small / 2);
        return `${a} × ${b} can be built from ${big} × ${half} and ${big} × ${small - half}. Also ${a} × ${b} = ${b} × ${a}.`;
    }

    function speakFeedback(message) {
        if (!('speechSynthesis' in window)) return;
        if (state.mode !== 'learn_mode') return;
        const utterance = new SpeechSynthesisUtterance(message);
        utterance.rate = 1;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
    }

    function nextQuestion() {
        if (state.sessionPaused) return;
        const question = engine.nextQuestion(state.profileId, state.sessionId);
        const activeSessionBeforeEnd = engine.activeSessions[state.sessionId];
        state.sessionEndReason = activeSessionBeforeEnd ? activeSessionBeforeEnd.lastEndReason : null;
        state.currentQuestion = question;
        state.answer = '';
        state.questionLocked = false;
        state.pausedDurationMs = 0;
        state.pausedStartedAt = null;
        updateAnswerDisplay();
        ui.masteryTeachingHint.classList.add('hidden');

        if (!question) {
            finishSession(false, state.sessionEndReason);
            return;
        }

        const activeSession = engine.activeSessions[state.sessionId];
        ui.masteryExpression.textContent = `${question.firstOperand} × ${question.secondOperand} = ?`;
        updateQuestionProgress(activeSession.askedCount, activeSession.targetQuestionCount);
        ui.masterySessionBadge.textContent = modeNames[state.mode] || 'Smart';
        ui.masteryFeedback.textContent = question.reinforcement
            ? 'Let’s revisit this one now.'
            : 'Try to answer from memory.';
        state.questionStartedAt = Date.now();
    }

    function computeResponseMs() {
        const now = Date.now();
        const pausedNow = state.pausedStartedAt ? (now - state.pausedStartedAt) : 0;
        return Math.max(0, now - state.questionStartedAt - state.pausedDurationMs - pausedNow);
    }

    function setTeachingHint(text) {
        ui.masteryTeachingHint.textContent = text;
        ui.masteryTeachingHint.classList.remove('hidden');
    }

    function submitAttempt(inputMethod, recognitionFailure) {
        if (!state.currentQuestion || state.questionLocked) return;
        if (!recognitionFailure && state.answer.trim() === '') {
            ui.masteryFeedback.textContent = 'Please enter an answer before submitting.';
            return;
        }
        state.questionLocked = true;
        const answerValue = state.answer === '' ? null : Number(state.answer);

        const result = engine.recordAttempt(state.profileId, state.sessionId, {
            factKey: state.currentQuestion.factKey,
            answer: answerValue,
            responseMs: computeResponseMs(),
            inputMethod: inputMethod || 'touch',
            assisted: ui.masteryTeachingHint.classList.contains('hidden') ? false : true,
            recognitionFailure: !!recognitionFailure
        });

        if (result && result.recognitionFailure) {
            ui.masteryFeedback.textContent = 'I could not hear that clearly. Try again with voice or keypad.';
            state.questionLocked = false;
            return;
        }
        if (result && result.invalidAnswer) {
            ui.masteryFeedback.textContent = 'Please enter an answer before submitting.';
            state.questionLocked = false;
            return;
        }

        const attemptInfo = {
            correct: !!(result && result.correct),
            classification: result ? result.classification : 'needs_reinforcement',
            responseMs: computeResponseMs()
        };
        state.sessionStats.push(attemptInfo);

        if (attemptInfo.correct) {
            ui.masteryFeedback.textContent = feedbackByClassification[attemptInfo.classification] || 'Great work!';
            if (state.mode === 'rapid_recall') {
                setTimeout(nextQuestion, 500);
            } else {
                setTimeout(nextQuestion, 850);
            }
        } else {
            const correctAnswer = result ? result.correctAnswer : state.currentQuestion.answer;
            ui.masteryFeedback.textContent = `You’re learning this one: ${state.currentQuestion.firstOperand} × ${state.currentQuestion.secondOperand} = ${correctAnswer}`;
            if (state.mode === 'learn_mode') {
                setTeachingHint(suggestionHint(state.currentQuestion));
            } else {
                setTeachingHint(`Tip: ${state.currentQuestion.firstOperand} × ${state.currentQuestion.secondOperand} is the same as ${state.currentQuestion.secondOperand} × ${state.currentQuestion.firstOperand}.`);
            }
            speakFeedback(`The correct answer is ${correctAnswer}`);
            setTimeout(nextQuestion, 1800);
        }
    }

    function finishSession(interrupted, endReason) {
        engine.endSession(state.profileId, state.sessionId, { interrupted: !!interrupted });
        const counted = state.sessionStats.filter((item) => Number.isFinite(item.responseMs));
        const answered = counted.length;
        const correct = counted.filter((item) => item.correct).length;
        const accuracy = answered ? Math.round((correct / answered) * 100) : 0;
        const medianMs = (() => {
            const ms = counted.filter((item) => item.correct).map((item) => item.responseMs).sort((a, b) => a - b);
            if (!ms.length) return 0;
            const mid = Math.floor(ms.length / 2);
            if (ms.length % 2 === 0) return Math.round((ms[mid - 1] + ms[mid]) / 2);
            return ms[mid];
        })();

        ui.masteryResultAnswered.textContent = String(answered);
        ui.masteryResultAccuracy.textContent = answered ? `${accuracy}%` : 'N/A';
        ui.masteryResultMedianTime.textContent = `${(medianMs / 1000).toFixed(1)}s`;
        if (endReason === 'no_eligible_facts' || endReason === 'no_selectable_facts') {
            ui.masteryResultMessage.textContent = 'No eligible multiplication facts match this setup. Adjust level, targeted options, or table overrides.';
        } else if (accuracy >= 90) {
            ui.masteryResultMessage.textContent = 'You remembered that much faster today!';
        } else if (accuracy >= 70) {
            ui.masteryResultMessage.textContent = 'You’re getting stronger at these facts!';
        } else {
            ui.masteryResultMessage.textContent = 'Great effort — each session builds stronger memory.';
        }
        state.sessionId = null;
        state.currentQuestion = null;
        state.sessionPaused = false;
        state.questionLocked = false;
        state.pausedStartedAt = null;
        showScreen(screens.masteryResult);
    }

    function renderDashboard() {
        const dashboard = engine.getDashboard(state.profileId);
        const analytics = engine.getParentAnalytics(state.profileId);
        ui.masteryCellDetail.textContent = 'Select a fact in the grid to see details.';
        ui.masteryDashboardSummary.innerHTML = `
            <div>Mastered facts: <strong>${Math.round(dashboard.masteredPercentage * 100)}%</strong></div>
            <div>Fluent facts: <strong>${Math.round(dashboard.fluentPercentage * 100)}%</strong></div>
            <div>Overall accuracy: <strong>${Math.round(analytics.overallAccuracy * 100)}%</strong></div>
            <div>Median response time: <strong>${analytics.medianResponseMs ? (analytics.medianResponseMs / 1000).toFixed(1) : '0.0'}s</strong></div>
        `;

        ui.masteryGrid.innerHTML = '';
        dashboard.cells.forEach((cell) => {
            const button = document.createElement('button');
            button.className = `mastery-grid-cell mastery-${cell.masteryState.replace(/_/g, '-')}`;
            button.textContent = `${cell.firstOperand}×${cell.secondOperand}`;
            button.setAttribute('aria-label', `${cell.firstOperand} times ${cell.secondOperand} is ${cell.masteryState.replace(/_/g, ' ')}`);
            button.addEventListener('click', () => {
                const percent = Math.round(cell.recentAccuracy * 100);
                const reviewDate = cell.nextReviewAt ? new Date(cell.nextReviewAt).toLocaleDateString() : 'N/A';
                ui.masteryCellDetail.innerHTML = `
                    <div class="review-label">Fact ${cell.firstOperand} × ${cell.secondOperand}</div>
                    <div class="review-expression">State: ${cell.masteryState.replace(/_/g, ' ')}</div>
                    <div class="review-answer">
                        <div class="review-answer-item"><span class="review-answer-label">Recent accuracy</span><span class="review-answer-value">${percent}%</span></div>
                        <div class="review-answer-item"><span class="review-answer-label">Median time</span><span class="review-answer-value">${cell.medianRecentCorrectMs ? (cell.medianRecentCorrectMs / 1000).toFixed(1) : '0.0'}s</span></div>
                        <div class="review-answer-item"><span class="review-answer-label">Attempts</span><span class="review-answer-value">${cell.attempts}</span></div>
                        <div class="review-answer-item"><span class="review-answer-label">Next review</span><span class="review-answer-value">${reviewDate}</span></div>
                    </div>
                `;
            });
            ui.masteryGrid.appendChild(button);
        });

        const weakList = analytics.weakestFacts.map((item) => item.factKey).join(', ') || 'None yet';
        ui.masteryParentAnalytics.innerHTML = `
            <h2 class="review-title">Parent Analytics</h2>
            <div class="review-list">
                <div class="review-item">
                    <div class="review-expression">Attempts last 7 days: ${analytics.attemptsLast7Days}</div>
                    <div class="review-expression">Attempts last 30 days: ${analytics.attemptsLast30Days}</div>
                    <div class="review-expression">Needs-review facts: ${analytics.factsNeedingReview}</div>
                    <div class="review-expression">Weakest facts: ${weakList}</div>
                </div>
            </div>
        `;
    }

    function startMasterySession(fromDashboard) {
        const profileId = normalizeProfileName(ui.masteryProfileName.value);
        const options = currentSetupOptions();
        const error = validateSetupOptions(options);
        setSetupError(error);
        if (error) return;

        state.profileId = profileId;
        saveLastProfile(profileId);
        state.mode = options.mode;
        state.sessionId = engine.startSession(profileId, options);
        state.sessionStats = [];
        state.currentQuestion = null;
        state.answer = '';
        state.sessionPaused = false;
        state.sessionEndReason = null;
        updateAnswerDisplay();
        ui.masteryPauseBtn.classList.remove('hidden');
        ui.masteryResumeBtn.classList.add('hidden');
        ui.masterySessionBadge.textContent = modeNames[state.mode] || 'Smart';
        showScreen(screens.masteryPractice);
        if (fromDashboard) ui.masteryFeedback.textContent = 'Welcome back! Let’s keep your facts strong.';
        nextQuestion();
    }

    function handleVisibilityChange() {
        if (!state.sessionId || !state.currentQuestion || state.sessionPaused) return;
        if (document.hidden && !state.pausedStartedAt) {
            state.pausedStartedAt = Date.now();
        } else if (!document.hidden && state.pausedStartedAt) {
            state.pausedDurationMs += Date.now() - state.pausedStartedAt;
            state.pausedStartedAt = null;
        }
    }

    function setupVoiceRecognition() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) return;
        ui.masteryVoiceBtn.classList.remove('hidden');
        const recognizer = new SpeechRecognition();
        recognizer.lang = 'en-US';
        recognizer.interimResults = false;
        recognizer.maxAlternatives = 1;
        recognizer.onresult = function (event) {
            const transcript = (event.results && event.results[0] && event.results[0][0] && event.results[0][0].transcript || '').toLowerCase();
            const match = transcript.match(/\d+/);
            if (!match) {
                submitAttempt('voice', true);
                return;
            }
            state.answer = String(Number(match[0]));
            updateAnswerDisplay();
            submitAttempt('voice', false);
        };
        recognizer.onerror = function () {
            submitAttempt('voice', true);
        };
        state.voiceRecognizer = recognizer;
    }

    function bindEvents() {
        ui.openMasteryBtn.addEventListener('click', () => {
            showScreen(screens.masterySetup);
            updateModeDependentControls();
        });
        ui.backFromMasterySetupBtn.addEventListener('click', () => showScreen(screens.setup));
        ui.openMasteryDashboardBtn.addEventListener('click', () => {
            state.profileId = normalizeProfileName(ui.masteryProfileName.value);
            saveLastProfile(state.profileId);
            renderDashboard();
            showScreen(screens.masteryDashboard);
        });
        ui.startMasteryBtn.addEventListener('click', () => startMasterySession(false));
        ui.masteryPracticeAgainBtn.addEventListener('click', () => startMasterySession(false));
        ui.masteryBackToSetupBtn.addEventListener('click', () => showScreen(screens.masterySetup));
        ui.masteryDashboardFromResultBtn.addEventListener('click', () => {
            renderDashboard();
            showScreen(screens.masteryDashboard);
        });
        ui.masteryStartSmartFromDashboardBtn.addEventListener('click', () => {
            ui.masteryMode.value = 'smart_practice';
            startMasterySession(true);
        });
        ui.masteryBackToSetupFromDashboardBtn.addEventListener('click', () => showScreen(screens.masterySetup));

        ui.masteryOverrideTablesCheck.addEventListener('change', () => {
            ui.masteryTableSelector.classList.toggle('hidden', !ui.masteryOverrideTablesCheck.checked);
        });
        ui.masteryMode.addEventListener('change', updateModeDependentControls);
        ui.masteryTargetedType.addEventListener('change', updateModeDependentControls);
        ui.masteryProfileName.addEventListener('change', () => {
            const profileId = normalizeProfileName(ui.masteryProfileName.value);
            ui.masteryProfileName.value = profileId;
            saveLastProfile(profileId);
        });

        ui.masteryNumButtons.forEach((button) => {
            button.addEventListener('click', () => {
                if (state.questionLocked) return;
                if (state.answer.length >= 4) return;
                state.answer += button.dataset.num;
                updateAnswerDisplay();
            });
        });

        ui.masteryClearBtn.addEventListener('click', () => {
            if (state.questionLocked) return;
            state.answer = '';
            updateAnswerDisplay();
        });
        ui.masteryBackspaceBtn.addEventListener('click', () => {
            if (state.questionLocked) return;
            state.answer = state.answer.slice(0, -1);
            updateAnswerDisplay();
        });
        ui.masterySubmitBtn.addEventListener('click', () => submitAttempt('touch', false));
        ui.masteryHintBtn.addEventListener('click', () => {
            if (!state.currentQuestion) return;
            const hint = suggestionHint(state.currentQuestion);
            setTeachingHint(hint);
            ui.masteryFeedback.textContent = 'Hint shown. Try solving it now.';
        });
        ui.masteryPauseBtn.addEventListener('click', () => {
            if (!state.sessionId || state.sessionPaused) return;
            state.sessionPaused = true;
            state.pausedStartedAt = Date.now();
            state.questionLocked = true;
            ui.masteryFeedback.textContent = 'Session paused.';
            ui.masteryPauseBtn.classList.add('hidden');
            ui.masteryResumeBtn.classList.remove('hidden');
        });
        ui.masteryResumeBtn.addEventListener('click', () => {
            if (!state.sessionId || !state.sessionPaused) return;
            state.sessionPaused = false;
            if (state.pausedStartedAt) {
                state.pausedDurationMs += Date.now() - state.pausedStartedAt;
                state.pausedStartedAt = null;
            }
            state.questionLocked = false;
            ui.masteryFeedback.textContent = 'Session resumed. Continue when ready.';
            ui.masteryPauseBtn.classList.remove('hidden');
            ui.masteryResumeBtn.classList.add('hidden');
        });
        ui.masteryEndSessionBtn.addEventListener('click', () => {
            if (!state.sessionId) return;
            finishSession(true, 'ended_by_user');
        });

        ui.masteryVoiceBtn.addEventListener('click', () => {
            if (!state.voiceRecognizer) return;
            state.voiceRecognizer.start();
        });

        document.addEventListener('keydown', (event) => {
            if (!screens.masteryPractice.classList.contains('active')) return;
            if (state.sessionPaused) return;
            if (event.key >= '0' && event.key <= '9') {
                if (!state.questionLocked && state.answer.length < 4) {
                    state.answer += event.key;
                    updateAnswerDisplay();
                }
                return;
            }
            if (event.key === 'Backspace') {
                if (!state.questionLocked) {
                    state.answer = state.answer.slice(0, -1);
                    updateAnswerDisplay();
                }
                return;
            }
            if (event.key === 'Enter') {
                submitAttempt('keyboard', false);
            }
        });

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('blur', handleVisibilityChange);
        window.addEventListener('focus', handleVisibilityChange);
        window.addEventListener('beforeunload', () => {
            if (state.sessionId) {
                engine.endSession(state.profileId, state.sessionId, { interrupted: true });
                state.sessionId = null;
            }
        });
    }

    setupVoiceRecognition();
    const initialProfile = normalizeProfileName(loadLastProfile());
    ui.masteryProfileName.value = initialProfile;
    state.profileId = initialProfile;
    bindEvents();
    updateModeDependentControls();
}());
