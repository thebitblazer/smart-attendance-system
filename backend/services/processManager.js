const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const { randomUUID } = require('crypto');
const { env } = require('../config/env');
const { HttpError } = require('../utils/httpError');

const PYTHON_DIR = path.join(__dirname, '..', '..', 'ai-model');
const cameraLocks = new Map(); // cameraIndex -> { type, id, teacherId }
const recognitionProcesses = new Map(); // sessionId -> state
const registrationJobs = new Map(); // jobId -> job

function pythonCommandArgs() {
  return env.pythonArgs.trim() ? env.pythonArgs.trim().split(/\s+/) : [];
}

function scriptPath(kind) {
  if (kind === 'recognition') return env.recognitionScript || path.join(PYTHON_DIR, 'recognize_face.py');
  return env.registrationScript || path.join(PYTHON_DIR, 'register_face.py');
}

function logPrefix(scope) {
  return `[python ${scope}]`;
}

function acquireCamera(cameraIndex, owner) {
  const existing = cameraLocks.get(cameraIndex);
  if (existing) {
    throw new HttpError(
      409,
      'CAMERA_BUSY',
      `Camera ${cameraIndex} is already in use. Close the other camera window or choose a different camera.`
    );
  }
  cameraLocks.set(cameraIndex, owner);
}

function releaseCamera(cameraIndex, owner) {
  const current = cameraLocks.get(cameraIndex);
  if (current && current.type === owner.type && current.id === owner.id) {
    cameraLocks.delete(cameraIndex);
  }
}

function isCameraBusy(cameraIndex) {
  return cameraLocks.has(cameraIndex);
}

function getCameraLocks() {
  return Array.from(cameraLocks.entries()).map(([camera_index, owner]) => ({ camera_index, ...owner }));
}

function spawnPython(script, args, extraEnv = {}) {
  const child = spawn(env.pythonExecutable, [...pythonCommandArgs(), script, ...args], {
    env: { ...process.env, PYTHONUNBUFFERED: '1', ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: false,
  });
  child.stdin.on('error', () => {});
  return child;
}

function attachOutput(child, prefix, onLine) {
  const stdout = readline.createInterface({ input: child.stdout });
  stdout.on('line', (line) => onLine(line.trim()));
  const stderr = readline.createInterface({ input: child.stderr });
  stderr.on('line', (line) => {
    if (line.trim()) console.log(prefix, line.trim());
  });
}

function parseEvent(line) {
  if (line.startsWith('RESULT:')) {
    try {
      return { type: 'RESULT', data: JSON.parse(line.slice('RESULT:'.length)) };
    } catch {
      return { type: 'LOG', line };
    }
  }
  if (!line.startsWith('EVENT:')) return { type: 'LOG', line };
  const [, name, ...rest] = line.split(':');
  return { type: 'EVENT', name, rest };
}

// ---------------------------------------------------------------------------
// Attendance recognition processes
// ---------------------------------------------------------------------------

function spawnRecognition({ sessionId, token, cameraIndex, teacherId, onExit }) {
  const owner = { type: 'session', id: sessionId, teacherId };
  acquireCamera(cameraIndex, owner);

  let child;
  try {
    child = spawnPython(
      scriptPath('recognition'),
      ['--session-id', String(sessionId), '--camera-index', String(cameraIndex)],
      {
        SA_SESSION_ID: String(sessionId),
        SA_RECOGNITION_TOKEN: token,
        SA_API_URL: env.internalApiUrl,
        SA_CAMERA_INDEX: String(cameraIndex),
      }
    );
  } catch (error) {
    releaseCamera(cameraIndex, owner);
    throw new HttpError(500, 'PYTHON_START_FAILED', `Could not start Python: ${error.message}`);
  }

  const state = {
    sessionId,
    cameraIndex,
    teacherId,
    owner,
    child,
    ready: false,
    stopRequestedByServer: false,
    stopReason: null,
    errorCode: null,
    errorMessage: null,
    exited: false,
    exitInfo: null,
    exitResolvers: [],
    onExit,
  };

  const readyPromise = new Promise((resolve, reject) => {
    state.resolveReady = resolve;
    state.rejectReady = reject;
  });

  const startTimer = setTimeout(() => {
    if (!state.ready && !state.exited) {
      state.errorCode = 'CAMERA_START_TIMEOUT';
      state.errorMessage = 'Camera did not start within 20 seconds.';
      state.rejectReady(new HttpError(504, state.errorCode, state.errorMessage));
      stopRecognition(sessionId, 4000).catch(() => {});
    }
  }, 20000);

  recognitionProcesses.set(sessionId, state);

  const settleReadyError = () => {
    if (state.ready) return;
    state.rejectReady(
      new HttpError(422, state.errorCode || 'CAMERA_START_FAILED', state.errorMessage || 'Camera process exited before it was ready.')
    );
  };

  attachOutput(child, logPrefix(`session ${sessionId}`), (line) => {
    const event = parseEvent(line);
    if (event.type === 'LOG') {
      if (event.line) console.log(logPrefix(`session ${sessionId}`), event.line);
      return;
    }
    if (event.type === 'RESULT') return;

    if (event.name === 'READY') {
      state.ready = true;
      clearTimeout(startTimer);
      state.resolveReady(state);
      return;
    }
    if (event.name === 'ERROR') {
      state.errorCode = event.rest[0] || 'RECOGNITION_ERROR';
      state.errorMessage = event.rest.slice(1).join(':') || 'Recognition process failed.';
      if (!state.ready) {
        settleReadyError();
      }
      return;
    }
    if (event.name === 'CAMERA_LOST') {
      state.errorCode = 'CAMERA_LOST';
      state.errorMessage = 'Camera disconnected or stopped returning frames. Attendance was not finalized.';
      state.stopReason = 'camera_lost';
      return;
    }
    if (event.name === 'STOPPED') {
      state.stopReason = event.rest[0] || state.stopReason;
    }
  });

  child.on('error', (error) => {
    clearTimeout(startTimer);
    state.errorCode = 'PYTHON_START_FAILED';
    state.errorMessage = `Could not start Python: ${error.message}`;
    if (!state.ready) settleReadyError();
    if (!state.exited) {
      state.exited = true;
      state.exitInfo = { code: null, signal: null, error: error.message };
      releaseCamera(cameraIndex, owner);
      if (recognitionProcesses.get(sessionId) === state) recognitionProcesses.delete(sessionId);
      for (const resolve of state.exitResolvers.splice(0)) resolve(state.exitInfo);
    }
  });

  // Wait for stdout to drain so the final STOPPED event is available.
  child.on('close', (code, signal) => {
    if (state.exited) return;
    clearTimeout(startTimer);
    state.exited = true;
    state.exitInfo = { code, signal };
    releaseCamera(cameraIndex, owner);
    if (recognitionProcesses.get(sessionId) === state) recognitionProcesses.delete(sessionId);
    for (const resolve of state.exitResolvers.splice(0)) resolve(state.exitInfo);

    if (!state.ready) {
      settleReadyError();
      return;
    }

    if (typeof state.onExit === 'function') {
      Promise.resolve(state.onExit(state)).catch((error) => {
        console.error(`[processManager] session ${sessionId} exit handler failed:`, error);
      });
    }
  });

  return { state, readyPromise };
}

function waitForExit(state, timeoutMs) {
  if (state.exited) return Promise.resolve(true);
  return new Promise((resolve) => {
    let timer;
    const done = () => {
      clearTimeout(timer);
      resolve(state.exited);
    };
    state.exitResolvers.push(done);
    timer = setTimeout(done, timeoutMs);
    timer.unref?.();
  });
}

async function stopRecognition(sessionId, timeoutMs = 8000) {
  const state = recognitionProcesses.get(sessionId);
  if (!state) return { stopped: false };
  state.stopRequestedByServer = true;
  try {
    if (state.child.stdin.writable) state.child.stdin.write('STOP\n');
  } catch {
    // The process may already be exiting.
  }

  const exitedGracefully = await waitForExit(state, timeoutMs);
  if (!exitedGracefully) {
    try {
      state.child.kill();
    } catch {
      // Ignore kill errors; the exit handler will clean up.
    }
    await waitForExit(state, 3000);
  }
  return { stopped: true, exitInfo: state.exitInfo };
}

function getRecognitionState(sessionId) {
  return recognitionProcesses.get(sessionId) || null;
}

async function shutdownAllRecognition() {
  await Promise.all([
    ...Array.from(recognitionProcesses.keys(), (id) => stopRecognition(id, 3000)),
    ...Array.from(registrationJobs.keys(), (id) => stopRegistration(id, 3000)),
  ]);
}

// ---------------------------------------------------------------------------
// Face registration jobs
// ---------------------------------------------------------------------------

function publicJob(job) {
  return {
    job_id: job.job_id,
    student_id: job.student_id,
    teacher_id: job.teacher_id,
    camera_index: job.camera_index,
    status: job.status,
    message: job.message,
    samples_captured: job.samples_captured,
    required_samples: job.required_samples,
    error: job.error,
    error_code: job.error_code,
  };
}

function scheduleJobCleanup(jobId) {
  const timer = setTimeout(() => registrationJobs.delete(jobId), 10 * 60 * 1000);
  timer.unref?.();
}

function assertNoRegistration(studentId) {
  for (const job of registrationJobs.values()) {
    if (!job.finalized && job.student_id === studentId) {
      throw new HttpError(409, 'REGISTRATION_BUSY', 'Finish or cancel face registration for this student first.');
    }
  }
}

function startRegistration({ studentId, cameraIndex, teacherId, onComplete }) {
  assertNoRegistration(studentId);
  const jobId = randomUUID();
  const owner = { type: 'registration', id: jobId, teacherId };
  acquireCamera(cameraIndex, owner);

  const job = {
    job_id: jobId,
    student_id: studentId,
    camera_index: cameraIndex,
    teacher_id: teacherId,
    status: 'starting',
    message: 'Starting camera...',
    samples_captured: 0,
    required_samples: 3,
    error: null,
    error_code: null,
    result: null,
    created_at: new Date().toISOString(),
    child: null,
    owner,
    cancelRequested: false,
    finalized: false,
  };
  registrationJobs.set(jobId, job);

  let child;
  try {
    child = spawnPython(
      scriptPath('registration'),
      ['--student-id', String(studentId), '--camera-index', String(cameraIndex), '--samples', '3']
    );
  } catch (error) {
    releaseCamera(cameraIndex, owner);
    registrationJobs.delete(jobId);
    job.status = 'failed';
    job.error_code = 'PYTHON_START_FAILED';
    job.error = `Could not start Python: ${error.message}`;
    throw new HttpError(500, job.error_code, job.error);
  }

  job.child = child;

  const startTimer = setTimeout(() => {
    if (job.status === 'starting') {
      job.timedOut = true;
      job.error_code = 'CAMERA_START_TIMEOUT';
      job.error = 'Camera did not start within 30 seconds.';
      stopRegistration(jobId).catch(() => {});
    }
  }, 30000);

  const finishJob = (status, fields = {}) => {
    if (job.finalized) return;
    job.finalized = true;
    clearTimeout(startTimer);
    job.status = status;
    Object.assign(job, fields);
    job.child = null;
    job.result = null;
    releaseCamera(cameraIndex, owner);
    scheduleJobCleanup(jobId);
  };

  attachOutput(child, logPrefix(`registration ${jobId.slice(0, 8)}`), (line) => {
    const event = parseEvent(line);
    if (event.type === 'LOG') {
      if (event.line) console.log(logPrefix(`registration ${jobId.slice(0, 8)}`), event.line);
      return;
    }
    if (event.type === 'RESULT') {
      job.result = event.data;
      return;
    }
    if (event.name === 'READY') {
      job.status = 'ready';
      job.message = 'Camera ready. Press SPACE to capture each sample, or ESC/Q to cancel.';
      return;
    }
    if (event.name === 'CAPTURE') {
      const [captured, total] = (event.rest[0] || '').split('/');
      job.samples_captured = Number(captured) || job.samples_captured;
      job.required_samples = Number(total) || job.required_samples;
      job.status = 'capturing';
      job.message = `Captured sample ${job.samples_captured} of ${job.required_samples}.`;
      return;
    }
    if (event.name === 'STATUS') {
      job.message = event.rest.join(':') || job.message;
      return;
    }
    if (event.name === 'ERROR') {
      job.error_code = event.rest[0] || 'REGISTRATION_ERROR';
      job.error = event.rest.slice(1).join(':') || 'Face registration failed.';
    }
  });

  child.on('error', (error) => {
    finishJob('failed', {
      error_code: 'PYTHON_START_FAILED',
      error: `Could not start Python: ${error.message}`,
    });
  });

  // Registration sends the captured samples on stdout just before exit.
  child.on('close', (code) => {
    if (job.finalized) return;
    if (job.cancelRequested) {
      if (job.timedOut) {
        finishJob('failed', { error_code: job.error_code, error: job.error });
      } else {
        finishJob('cancelled', { message: 'Face registration cancelled.' });
      }
      return;
    }
    if (code === 0 && job.result && job.result.status === 'ok') {
      job.status = 'saving';
      job.message = 'Saving encrypted face template...';
      clearTimeout(startTimer);
      Promise.resolve(onComplete(job.result))
        .then(() => {
          finishJob('completed', { message: 'Face registered successfully.' });
        })
        .catch((error) => {
          finishJob('failed', {
            error_code: error.code || 'SAVE_FAILED',
            error: error.message || 'Could not save face registration.',
          });
        });
      return;
    }
    if (job.result && job.result.status === 'cancelled') {
      finishJob('cancelled', { message: 'Face registration cancelled.' });
      return;
    }
    finishJob('failed', {
      error_code: job.error_code || 'REGISTRATION_FAILED',
      error: job.error || `Camera process exited with code ${code}.`,
    });
  });

  return publicJob(job);
}

async function stopRegistration(jobId, timeoutMs = 5000) {
  const job = registrationJobs.get(jobId);
  if (!job) return { stopped: false };
  if (job.finalized || !job.child) return { stopped: true };

  job.cancelRequested = true;
  if (job.status !== 'cancelling') {
    job.status = 'cancelling';
    job.message = 'Cancelling face registration...';
  }
  try {
    if (job.child.stdin.writable) job.child.stdin.write('STOP\n');
  } catch {
    // Ignore write errors.
  }

  const started = Date.now();
  while (!job.finalized && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!job.finalized && job.child) {
    try {
      job.child.kill();
    } catch {
      // Ignore kill errors.
    }
  }
  return { stopped: true };
}

function getRegistrationJob(jobId) {
  const job = registrationJobs.get(jobId);
  return job ? publicJob(job) : null;
}

module.exports = {
  acquireCamera,
  releaseCamera,
  isCameraBusy,
  getCameraLocks,
  spawnRecognition,
  stopRecognition,
  getRecognitionState,
  shutdownAllRecognition,
  startRegistration,
  assertNoRegistration,
  stopRegistration,
  getRegistrationJob,
  publicJob,
};
