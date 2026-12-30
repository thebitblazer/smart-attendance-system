import React, { useEffect, useMemo, useState } from 'react';
import api, { getErrorMessage } from '../api';
import usePolling from '../hooks';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Modal, PageHeader, Spinner, StatCard,
} from '../components/ui';
import {
  formatClockTime,
  formatDate,
  formatDuration,
  formatTime,
  sessionStatusLabel,
  sourceLabel,
} from '../utils';

function parseServerDate(value) {
  if (!value) return null;
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date;
}

function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function statusTone(status) {
  if (status === 'active') return 'good';
  if (status === 'interrupted') return 'warn';
  if (status === 'completed') return 'neutral';
  if (status === 'failed') return 'bad';
  return 'info';
}

export default function LiveAttendance({ sessionId, navigate }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [now, setNow] = useState(Date.now());
  const [actionBusy, setActionBusy] = useState(null);
  const [confirmStop, setConfirmStop] = useState(false);

  const [manualTarget, setManualTarget] = useState(null);
  const [manualReason, setManualReason] = useState('');
  const [manualError, setManualError] = useState('');
  const [manualBusy, setManualBusy] = useState(false);

  const status = data?.session?.status;
  const shouldPoll = Boolean(sessionId) && (!data || ['starting', 'active', 'interrupted'].includes(status));

  usePolling(async () => {
    if (!sessionId) return;
    try {
      const response = await api.get(`/sessions/${sessionId}`);
      setData(response.data);
      setPollError('');
      setError('');
    } catch (err) {
      setPollError(getErrorMessage(err, 'Live updates are temporarily unavailable. Retrying...'));
      if (!data) setError(getErrorMessage(err, 'Could not load the attendance session'));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, shouldPoll ? 2000 : null, [sessionId]);

  useEffect(() => {
    if (!status || status === 'completed' || status === 'failed') return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  const session = data?.session;
  const students = useMemo(() => data?.students || [], [data]);

  const elapsedSeconds = useMemo(() => {
    if (!session?.started_at) return 0;
    const start = parseServerDate(session.started_at);
    const end = session.end_at ? parseServerDate(session.end_at) : new Date(now);
    if (!start || !end) return 0;
    return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
  }, [session, now]);

  const presentStudents = useMemo(
    () => students.filter((student) => student.status === 'present').sort((a, b) => {
      const left = parseServerDate(a.marked_at)?.getTime() || 0;
      const right = parseServerDate(b.marked_at)?.getTime() || 0;
      return right - left;
    }),
    [students]
  );
  const pendingStudents = useMemo(() => students.filter((student) => student.status === 'pending'), [students]);

  async function stopOrFinalize() {
    if (!session) return;
    setActionBusy('stop');
    setError('');
    try {
      const endpoint = session.status === 'interrupted' ? 'finalize' : 'stop';
      const response = await api.post(`/sessions/${session.session_id}/${endpoint}`, {}, { timeout: 35000 });
      setData(response.data);
      setConfirmStop(false);
      setPollError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not stop the attendance session'));
      setConfirmStop(false);
    } finally {
      setActionBusy(null);
    }
  }

  async function resume() {
    if (!session) return;
    setActionBusy('resume');
    setError('');
    try {
      const response = await api.post(`/sessions/${session.session_id}/resume`, {}, { timeout: 35000 });
      setData(response.data);
      setPollError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not resume the camera'));
    } finally {
      setActionBusy(null);
    }
  }

  function openManual(student) {
    setManualTarget(student);
    setManualReason('');
    setManualError('');
  }

  async function submitManual(event) {
    event.preventDefault();
    if (!manualTarget || !session) return;
    if (manualReason.trim().length < 3) {
      setManualError('Enter a short reason (at least 3 characters).');
      return;
    }
    setManualBusy(true);
    setManualError('');
    try {
      const response = await api.post(`/sessions/${session.session_id}/manual-present`, {
        student_id: manualTarget.student_id,
        reason: manualReason.trim(),
      });
      setData(response.data);
      setManualTarget(null);
    } catch (err) {
      setManualError(getErrorMessage(err, 'Could not mark student present'));
    } finally {
      setManualBusy(false);
    }
  }

  if (loading && !data) return <Spinner label="Loading attendance session..." />;

  if (!session) {
    return (
      <div>
        <PageHeader title="Attendance" />
        {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}
        <Card>
          <EmptyState
            icon="live"
            title="Session not available"
            message="The session could not be loaded. It may have been removed or belongs to another teacher."
            action={(
              <div className="empty-actions">
                <button type="button" className="btn btn-primary" onClick={() => navigate('attendance')}>Back to attendance</button>
                <button type="button" className="btn btn-secondary" onClick={() => navigate('history')}>Open History</button>
              </div>
            )}
          />
        </Card>
      </div>
    );
  }

  const isCompleted = session.status === 'completed';
  const isActive = session.status === 'active';
  const isInterrupted = session.status === 'interrupted';
  const isStarting = session.status === 'starting';
  const pendingForConfirm = session.pending_count;

  return (
    <div>
      <PageHeader
        title="Attendance"
        actions={(isCompleted || session.status === 'failed') && (
          <button type="button" className="btn btn-secondary" onClick={() => navigate('attendance')} disabled={Boolean(actionBusy)}>
            <Icon name="play" size={16} /> Start new session
          </button>
        )}
      />

      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}
      {pollError && <Alert type="warning" onClose={() => setPollError('')}>{pollError}</Alert>}

      <div className="live-header card">
        <div className="live-title">
          <div className="eyebrow">{session.subject_code} · {formatDate(session.session_date)}</div>
          <h2>{session.subject_name}</h2>
          <p>{session.class_name} · {session.department} · Teacher: {session.teacher_name}</p>
          <div className="live-meta">
            <Badge tone={statusTone(session.status)}>{sessionStatusLabel(session.status)}</Badge>
            <span className={`camera-chip ${isActive ? 'camera-on' : isInterrupted ? 'camera-warn' : 'camera-off'}`}>
              <span className={`status-dot status-${session.status}`} />
              {isActive && `Camera ${session.camera_index} running`}
              {isStarting && 'Opening camera...'}
              {isInterrupted && 'Camera stopped'}
              {isCompleted && 'Camera closed'}
              {session.status === 'failed' && 'Camera failed'}
            </span>
            <span className="live-time">Started {session.started_at ? formatTime(session.started_at.slice(11, 19)) : '—'}</span>
          </div>
        </div>
        <div className="live-clock">
          <span className="live-clock-label">{isCompleted ? 'Session duration' : 'Elapsed time'}</span>
          <strong>{formatDuration(elapsedSeconds)}</strong>
          <span className="live-clock-sub">{isCompleted ? `Ended ${session.end_at ? formatTime(session.end_at.slice(11, 19)) : '—'}` : ''}</span>
        </div>
      </div>

      {isStarting && (
        <Alert type="info">Opening camera {session.camera_index} and loading face templates for this class. This usually takes a few seconds.</Alert>
      )}
      {isInterrupted && (
        <Alert type="error">
          <strong>Recognition stopped unexpectedly.</strong> {session.error_message || 'The camera process is no longer running.'} No remaining students have been marked absent yet.
          {' '}You can resume the camera or finalize the session explicitly.
        </Alert>
      )}
      {isCompleted && (
        <Alert type="success">
          Session completed at {session.end_at ? formatTime(session.end_at.slice(11, 19)) : '—'}. All remaining students were marked Absent. The report is saved.
        </Alert>
      )}

      <div className="stats-grid session-stats">
        <StatCard label="Total enrolled" value={session.total_students} />
        <StatCard label="Present" value={session.present_count} />
        {isCompleted ? (
          <StatCard label="Absent" value={session.absent_count} />
        ) : (
          <StatCard label="Pending" value={session.pending_count} />
        )}
        <StatCard label="Attendance" value={`${session.attendance_percentage}%`} />
        <div className="progress-track" aria-hidden="true">
          <div className="progress-fill" style={{ width: Math.min(100, Number(session.attendance_percentage) || 0) + '%' }} />
        </div>
      </div>

      <div className="live-actions">
        {isActive && (
          <>
            <button type="button" className="btn btn-danger" onClick={() => setConfirmStop(true)} disabled={Boolean(actionBusy)}>
              <Icon name="stop" size={16} /> {actionBusy === 'stop' ? 'Stopping camera...' : 'Stop attendance'}
            </button>
            <span className="inline-note">Q or Esc in the camera window also finalizes attendance.</span>
          </>
        )}
        {isInterrupted && (
          <>
            <button type="button" className="btn btn-primary btn-lg" onClick={resume} disabled={Boolean(actionBusy)}>
              <Icon name="refresh" size={18} /> {actionBusy === 'resume' ? 'Resuming camera...' : 'Resume Camera'}
            </button>
            <button type="button" className="btn btn-danger btn-lg" onClick={() => setConfirmStop(true)} disabled={Boolean(actionBusy)}>
              <Icon name="stop" size={18} /> {actionBusy === 'stop' ? 'Finalizing...' : 'Finalize Session'}
            </button>
          </>
        )}
        {isCompleted && (
          <>
            <button type="button" className="btn btn-primary" onClick={() => navigate('reports')}>
              <Icon name="reports" size={17} /> Open reports
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => navigate('history')}>
              <Icon name="history" size={17} /> Attendance history
            </button>
          </>
        )}
        {isStarting && <span className="inline-note">Please wait while the camera starts...</span>}
      </div>

      {isCompleted ? (
        <Card title="Final attendance report" padded={false}>
          {students.length === 0 ? (
            <EmptyState icon="reports" title="No attendance rows" message="No students were enrolled when this session ran." />
          ) : (
            <div className="table-wrap">
              <table className="responsive-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>USN</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Marked at</th>
                    <th>Note / correction</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((student) => (
                    <tr key={student.record_id || student.student_id}>
                      <td data-label="Student" className="cell-main">{student.name}</td>
                      <td data-label="USN">{student.usn}</td>
                      <td data-label="Status"><Badge tone={student.status === 'present' ? 'good' : 'bad'}>{student.status === 'present' ? 'Present' : 'Absent'}</Badge></td>
                      <td data-label="Source">{sourceLabel(student.source)}</td>
                      <td data-label="Marked at">{student.marked_at ? formatClockTime(student.marked_at) : '—'}</td>
                      <td data-label="Note / correction">
                        {student.correction_reason && <div><span className="cell-sub">Correction:</span> {student.correction_reason}</div>}
                        {student.manual_note && <div><span className="cell-sub">Manual entry:</span> {student.manual_note}</div>}
                        {!student.correction_reason && !student.manual_note && '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <div className="live-columns">
          <Card title={`Present students (${presentStudents.length})`}>
            {presentStudents.length === 0 ? (
              <EmptyState icon="face" title="No students marked present yet" message="Keep faces clearly visible to the camera." />
            ) : (
              <div className="student-list">
                {presentStudents.map((student) => (
                  <div className="student-row present" key={student.student_id}>
                    <div className="avatar">{initials(student.name)}</div>
                    <div className="student-row-main">
                      <strong>{student.name}</strong>
                      <span>{student.usn}</span>
                      {student.manual_note && <span className="student-note">Reason: {student.manual_note}</span>}
                    </div>
                    <div className="student-row-side">
                      <Badge tone={student.source === 'manual' ? 'warn' : 'good'}>
                        {student.source === 'manual' ? 'Manual' : 'Face'}
                      </Badge>
                      <span>{student.marked_at ? formatClockTime(student.marked_at) : '—'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={`Pending students (${pendingStudents.length})`} subtitle={pendingStudents.length ? 'Pending students are marked absent when you finalize.' : undefined}>
            {pendingStudents.length === 0 ? (
              <EmptyState icon="check" title="Everyone is marked present" />
            ) : (
              <div className="student-list">
                {pendingStudents.map((student) => (
                  <div className="student-row pending" key={student.student_id}>
                    <div className="avatar muted-avatar">{initials(student.name)}</div>
                    <div className="student-row-main">
                      <strong>{student.name}</strong>
                      <span>{student.usn}</span>
                    </div>
                    <div className="student-row-side">
                      <Badge tone="neutral">Pending</Badge>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openManual(student)}
                        disabled={!isActive && !isInterrupted}
                      >
                        Mark present
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {pendingStudents.length > 0 && (
              <p className="inline-note manual-note">For students without consent or a clear match, mark attendance manually and record the reason.</p>
            )}
          </Card>
        </div>
      )}

      {confirmStop && (
        <ConfirmDialog
          title={isInterrupted ? 'Finalize interrupted session?' : 'Stop attendance and finalize?'}
          message={isInterrupted
            ? `Finalize this session now? ${pendingForConfirm} pending student(s) will be marked Absent. You cannot resume after finalizing.`
            : `This closes camera ${session.camera_index}, stops recognition and marks ${pendingForConfirm} pending student(s) as Absent. You can correct individual records later with a reason.`}
          confirmLabel={isInterrupted ? 'Finalize session' : 'Stop & finalize'}
          busy={actionBusy === 'stop'}
          onConfirm={stopOrFinalize}
          onCancel={() => setConfirmStop(false)}
        />
      )}

      {manualTarget && (
        <Modal
          title="Mark student present manually"
          subtitle={`${manualTarget.name} · ${manualTarget.usn}`}
          onClose={manualBusy ? undefined : () => setManualTarget(null)}
          size="sm"
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setManualTarget(null)} disabled={manualBusy}>Cancel</button>
              <button type="submit" form="manual-form" className="btn btn-primary" disabled={manualBusy}>
                {manualBusy ? 'Saving...' : 'Mark present'}
              </button>
            </>
          )}
        >
          {manualError && <Alert type="error">{manualError}</Alert>}
          <form id="manual-form" onSubmit={submitManual} className="form-stack">
            <p className="confirm-message">
              Use this only when face recognition cannot mark the student, for example because they did not consent or their face is covered.
            </p>
            <Field label="Reason for manual marking" required hint="Stored with the attendance record and shown in reports.">
              <textarea
                rows={3}
                value={manualReason}
                onChange={(event) => setManualReason(event.target.value)}
                placeholder="e.g. Student did not consent to face recognition"
                maxLength={255}
                required
                autoFocus
              />
            </Field>
          </form>
        </Modal>
      )}
    </div>
  );
}
