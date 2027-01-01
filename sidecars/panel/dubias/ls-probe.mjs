// Isolated Antigravity Language Server ConversationService sampler for Dubias probes.
// Sends only standardized numeric prompts with NO projectId/environmentId,
// aborts on any tool-call step, and ALWAYS deletes the probe conversation in finally.

export const CREATE_CONVERSATION_METHOD = '/product.v1.ConversationService/CreateConversation';
export const GET_CONVERSATION_METHOD = '/product.v1.ConversationService/GetConversation';
export const DELETE_CONVERSATION_METHOD = '/product.v1.ConversationService/DeleteConversation';
export const GET_TRAJECTORY_STEPS_METHOD = '/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps';

export const DEFAULT_PROBE_TIMEOUT_MS = 300_000;
export const DEFAULT_POLL_INTERVAL_MS = 750;
const MAX_RESPONSE_CHARS = 250_000;

const TOOL_STEP_RE = /(?:TOOL|RUN_COMMAND|COMMAND_EXECUTION|CODE_ACTION|VIEW_FILE|WRITE_TO_FILE|REPLACE_FILE|GREP_SEARCH|FIND_BY_NAME|SEARCH_WEB|READ_URL|MCP_|BROWSER_)/i;
const TERMINAL_ERROR_STATES = new Set([
  'RUN_STATE_ERROR',
  'RUN_STATE_FAILED',
  'RUN_STATE_CANCELLED',
  'RUN_STATE_CANCELED',
  'RUN_STATE_ABORTED',
]);

function makeAbortError(message = 'Dubias probe cancelled') {
  return Object.assign(new Error(message), { name: 'AbortError', code: 'CANCELLED' });
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw makeAbortError();
  }
}

function sleepWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

function isToolCallStep(step) {
  if (!step || typeof step !== 'object') return false;
  const type = String(step.type || step.stepType || '');
  if (type && TOOL_STEP_RE.test(type) && !/PLANNER_RESPONSE|USER_INPUT|EPHEMERAL_MESSAGE/i.test(type)) {
    return true;
  }
  if (
    step.runCommand
    || step.mcpTool
    || step.toolCall
    || step.toolCalls?.length
    || step.commandExecution
    || step.codeAction
    || step.searchWeb
  ) {
    return true;
  }
  const planner = step.plannerResponse;
  if (planner && Array.isArray(planner.toolCalls) && planner.toolCalls.length > 0) {
    return true;
  }
  return false;
}

function extractStepText(step) {
  if (!step || typeof step !== 'object') return '';
  const type = String(step.type || step.stepType || '');
  const isPlanner = /PLANNER_RESPONSE/i.test(type) || Boolean(step.plannerResponse);
  if (!isPlanner) return '';
  const pr = step.plannerResponse;
  if (pr && typeof pr === 'object') {
    const candidate = pr.modifiedResponse ?? pr.response ?? pr.text ?? pr.content;
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }
  if (typeof step.text === 'string' && step.text.trim()) return step.text;
  if (typeof step.response === 'string' && step.response.trim()) return step.response;
  return '';
}

/**
 * Inspect trajectory steps: reject immediately if any tool calls occurred,
 * and return the final PLANNER_RESPONSE text.
 */
export function extractPlannerResponseAndCheckTools(stepsPayload) {
  const steps = Array.isArray(stepsPayload)
    ? stepsPayload
    : Array.isArray(stepsPayload?.steps)
      ? stepsPayload.steps
      : Array.isArray(stepsPayload?.trajectory?.steps)
        ? stepsPayload.trajectory.steps
        : [];

  let responseText = '';
  for (const step of steps) {
    if (isToolCallStep(step)) {
      throw Object.assign(new Error('Dubias probe rejected: model invoked a tool'), {
        code: 'TOOL_CALL_DETECTED',
      });
    }
    const text = extractStepText(step);
    if (text) {
      responseText = text;
    }
  }

  if (!responseText.trim()) {
    throw Object.assign(new Error('Dubias probe returned empty planner response'), {
      code: 'EMPTY_RESPONSE',
    });
  }
  if (responseText.length > MAX_RESPONSE_CHARS) {
    throw Object.assign(new Error('Dubias probe response exceeded size limit'), {
      code: 'RESPONSE_TOO_LARGE',
    });
  }
  return responseText;
}

function extractConversationId(response) {
  if (!response || typeof response !== 'object') return null;
  const id = response.conversationId
    ?? response.conversation?.conversationId
    ?? response.conversation?.id
    ?? response.cascadeId
    ?? response.id;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

function extractRunState(response) {
  if (!response || typeof response !== 'object') return '';
  return String(
    response.state?.runState
    ?? response.conversation?.state?.runState
    ?? response.runState
    ?? '',
  );
}

/**
 * Execute a single isolated Dubias challenge against the local Antigravity Language Server.
 * Guarantees DeleteConversation is called in finally on success, error, tool-call rejection, or abort.
 */
export async function probeChallengeWithLs({
  callLsRpc,
  model = null,
  prompt,
  existingConversationId = null,
  onConversationCreated = null,
  signal = undefined,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
} = {}) {
  if (typeof callLsRpc !== 'function') {
    throw Object.assign(new Error('Language Server RPC client unavailable'), { code: 'LS_OFFLINE' });
  }
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw Object.assign(new Error('Challenge prompt is required'), { code: 'INVALID_PROMPT' });
  }
  throwIfAborted(signal);

  const deadlineController = new AbortController();
  let timedOut = false;
  const onParentAbort = () => deadlineController.abort();
  signal?.addEventListener?.('abort', onParentAbort, { once: true });
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    deadlineController.abort();
  }, Math.max(100, timeoutMs));
  if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();

  let conversationId = typeof existingConversationId === 'string' && existingConversationId.trim()
    ? existingConversationId.trim()
    : null;

  try {
    if (!conversationId) {
      // Strictly omit projectId and environmentId so zero workspace files are attached.
      const createPayload = {
        title: 'Dubias Probe',
        tags: ['dubias-probe'],
        prompt: [{ text: prompt }],
        ...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
      };

      const created = await callLsRpc(CREATE_CONVERSATION_METHOD, createPayload, {
        signal: deadlineController.signal,
      });
      conversationId = extractConversationId(created);
      if (!conversationId) {
        throw Object.assign(new Error('CreateConversation did not return a conversationId'), {
          code: 'CREATE_FAILED',
        });
      }
      if (typeof onConversationCreated === 'function') {
        await Promise.resolve(onConversationCreated(conversationId)).catch(() => {});
      }
    }

    // Poll GetConversation until RUN_STATE_IDLE.
    while (true) {
      if (deadlineController.signal.aborted) {
        throw timedOut
          ? Object.assign(new Error('Dubias probe timed out'), { code: 'TIMEOUT' })
          : makeAbortError();
      }

      const statusRes = await callLsRpc(
        GET_CONVERSATION_METHOD,
        { conversationId },
        { signal: deadlineController.signal },
      );
      const runState = extractRunState(statusRes);
      if (runState === 'RUN_STATE_IDLE') {
        break;
      }
      if (TERMINAL_ERROR_STATES.has(runState)) {
        throw Object.assign(new Error(`Dubias probe terminated with state ${runState}`), {
          code: 'PROBE_FAILED',
        });
      }

      await sleepWithSignal(pollIntervalMs, deadlineController.signal);
    }

    if (deadlineController.signal.aborted) {
      throw timedOut
        ? Object.assign(new Error('Dubias probe timed out'), { code: 'TIMEOUT' })
        : makeAbortError();
    }

    const stepsRes = await callLsRpc(
      GET_TRAJECTORY_STEPS_METHOD,
      { cascadeId: conversationId },
      { signal: deadlineController.signal },
    );

    return extractPlannerResponseAndCheckTools(stepsRes);
  } catch (err) {
    if (timedOut && err?.code !== 'TIMEOUT') {
      throw Object.assign(new Error('Dubias probe timed out'), { code: 'TIMEOUT' });
    }
    if (signal?.aborted && err?.code !== 'CANCELLED') {
      throw makeAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    signal?.removeEventListener?.('abort', onParentAbort);
    if (conversationId) {
      // Always clean up the probe conversation even if the parent signal was aborted.
      try {
        await callLsRpc(DELETE_CONVERSATION_METHOD, { conversationId });
      } catch {
        // Best-effort cleanup; never mask the primary result or error.
      }
    }
  }
}

/**
 * Sample all challenges sequentially via the isolated LS ConversationService probe.
 * Supports resuming mid-run from initialAnswers and an existing in-flight conversationId.
 */
export async function sampleChallengesWithLs({
  callLsRpc,
  model = null,
  challenges = [],
  initialAnswers = [],
  resumeConversationId = null,
  signal = undefined,
  onProgress = null,
  onConversationCreated = null,
  onStepComplete = null,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
} = {}) {
  const answers = Array.isArray(initialAnswers) ? initialAnswers.slice() : [];
  let pendingCid = typeof resumeConversationId === 'string' && resumeConversationId.trim()
    ? resumeConversationId.trim()
    : null;

  for (let i = answers.length; i < challenges.length; i++) {
    throwIfAborted(signal);
    const challenge = challenges[i];
    if (typeof onProgress === 'function') {
      onProgress({ step: i + 1, total: challenges.length });
    }
    const existingCid = pendingCid;
    pendingCid = null;
    const text = await probeChallengeWithLs({
      callLsRpc,
      model,
      prompt: challenge.prompt,
      existingConversationId: existingCid,
      onConversationCreated: (cid) => onConversationCreated?.({ step: i + 1, conversationId: cid }),
      signal,
      timeoutMs,
      pollIntervalMs,
    });
    const answer = {
      text,
      expected_count: challenge.expected_count,
    };
    answers.push(answer);
    if (typeof onStepComplete === 'function') {
      await Promise.resolve(onStepComplete({ step: i + 1, answers: answers.slice() })).catch(() => {});
    }
  }
  return answers;
}
