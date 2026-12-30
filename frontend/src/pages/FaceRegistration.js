import React, { useCallback, useEffect, useState } from 'react';
import api, { getErrorMessage } from '../api';
import Icon from '../components/Icon';
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, PageHeader, Spinner,
} from '../components/ui';

const ACTIVE_JOB_STATUSES = ['starting', 'ready', 'capturing', 'saving', 'cancelling'];

function jobTone(status) {
  if (status === 'completed') return 'good';
  if (status === 'failed') return 'bad';
  if (status === 'cancelled') return 'neutral';
  return 'info';
}

function jobLabel(status) {
  const labels = {
    starting: 'Opening camera',
    ready: 'Camera ready',
    capturing: 'Capturing samples',
    saving: 'Saving template',
    cancelling: 'Cancelling',
    completed: 'Completed',
    cancelled: 'Cancelled',
    failed: 'Failed',
  };
  return labels[status] || status;
}

export default function FaceRegistration({ initialStudentId }) {
  const [students, setStudents] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [studentId, setStudentId] = useState(initialStudentId);
  const [cameraIndex, setCameraIndex] = useState(0);
  const [consent, setConsent] = useState(false);
  const [starting, setStarting] = useState(false);
  const [job, setJob] = useState(null);
  const [cancelling, setCancelling] = useState(false);

  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [consentBusyId, setConsentBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const [studentRes, cameraRes] = await Promise.all([
        api.get('/students?status=active'),
        api.get('/system/cameras'),
      ]);
      setStudents(studentRes.data.students);
      setCameras(cameraRes.data.cameras);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not load face registration data'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const selected = students.find((student) => String(student.student_id) === String(studentId));
  const jobActive = job && ACTIVE_JOB_STATUSES.includes(job.status);

  useEffect(() => {
    if (!jobActive) return undefined;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const response = await api.get(`/face/registrations/jobs/${job.job_id}`);
        if (stopped) return;
        const next = response.data.job;
        setJob(next);
        if (next.status === 'completed') {
          setMessage('Face registered successfully. The encrypted template is ready for attendance.');
          setConsent(false);
          load();
        } else if (next.status === 'failed') {
          setError(next.error || 'Face registration failed.');
        } else if (next.status === 'cancelled') {
          setMessage('Face registration was cancelled. No template was saved.');
        }
      } catch (err) {
        if (!stopped) setError(getErrorMessage(err, 'Lost contact with the registration job'));
      }
    }, 800);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [job?.job_id, jobActive, load]); // eslint-disable-line react-hooks/exhaustive-deps

  async function startRegistration(event) {
    event.preventDefault();
    setError('');
    setMessage('');
    if (!studentId) {
      setError('Select a student first.');
      return;
    }
    if (!consent) {
      setError('Confirm that the student has been informed and consents to face registration.');
      return;
    }
    setStarting(true);
    setJob(null);
    try {
      const response = await api.post('/face/registrations', {
        student_id: Number(studentId),
        camera_index: Number(cameraIndex),
        consent_given: true,
      }, { timeout: 30000 });
      setJob(response.data.job);

    } catch (err) {
      setError(getErrorMessage(err, 'Could not start face registration'));
    } finally {
      setStarting(false);
    }
  }

  async function cancelJob() {
    if (!job) return;
    setCancelling(true);
    try {
      const response = await api.post(`/face/registrations/jobs/${job.job_id}/cancel`);
      setJob(response.data.job);
      setConsent(false);
      if (response.data.job.status === 'cancelled') setMessage('Capture cancelled. No template was saved.');
    } catch (err) {
      setError(getErrorMessage(err, 'Could not cancel registration'));
    } finally {
      setCancelling(false);
    }
  }

  async function deleteFace() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api.delete(`/face/students/${deleting.student_id}`);
      setMessage(`Face encoding deleted for ${deleting.name}. They will not be recognized until re-registered.`);
      setDeleting(null);
      if (String(studentId) === String(deleting.student_id)) {
        setStudentId('');
        setConsent(false);
        setJob(null);
      }
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not delete face encoding'));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function confirmConsent(student) {
    setConsentBusyId(student.student_id);
    try {
      await api.post(`/face/students/${student.student_id}/confirm-consent`, { consent_given: true });
      setMessage(`Consent recorded for ${student.name}. Face recognition is now active.`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not record consent'));
    } finally {
      setConsentBusyId(null);
    }
  }

  if (loading) return <Spinner label="Loading face registrations..." />;

  return (
    <div>
      <PageHeader title="Face registration" />

      {message && <Alert type="success" onClose={() => setMessage('')}>{message}</Alert>}
      {error && <Alert type="error" onClose={() => setError('')}>{error}</Alert>}

      <div className="registration">
        <Card>
          {students.length === 0 ? (
            <EmptyState icon="students" title="No active students" message="Add an active student before registering a face." />
          ) : (
            <form onSubmit={startRegistration} className="form-stack">
              <div className="form-grid two">
              <Field label="Student" required>
                <select value={studentId} disabled={starting || jobActive} onChange={(event) => { setStudentId(event.target.value); setConsent(false); setMessage(''); setJob(null); setError(''); }} required>
                  <option value="">Select an active student</option>
                  {students.map((student) => (
                    <option key={student.student_id} value={student.student_id}>
                      {student.name} · {student.usn} {student.face_registered ? '(already registered)' : ''}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Camera" required>
                <select value={cameraIndex} onChange={(event) => setCameraIndex(Number(event.target.value))} disabled={starting || jobActive}>
                  {cameras.map((camera) => (
                    <option key={camera.index} value={camera.index} disabled={camera.in_use && camera.index !== cameraIndex}>
                      {camera.label}{camera.in_use ? ' — in use' : ''}
                    </option>
                  ))}
                </select>
              </Field>

              </div>
              {selected?.face_registered && <Alert type="warning">Continuing will replace the face template for {selected.name}.</Alert>}
              <p className="inline-note">Keep one face in view. Press <strong>Space</strong> for each of three samples, or <strong>Esc</strong> to cancel. Only the encrypted template is saved.</p>
              <label className="checkbox-row">
                <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} disabled={starting || jobActive} />
                <span>
                  <strong>Student consent confirmed.</strong> The student has been informed that a face encoding will be stored for attendance and knows they may request deletion or use the manual attendance alternative.
                </span>
              </label>

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={starting || jobActive || !selected || !consent}>
                  <Icon name="camera" size={17} />
                  {starting ? 'Opening camera...' : selected?.face_registered ? 'Replace face template' : 'Start camera & capture'}
                </button>
              </div>
            </form>
          )}

          {job && (
            <div className="job-panel">
              <div className="job-head">
                <strong>Capture progress</strong>
                <Badge tone={jobTone(job.status)}>{jobLabel(job.status)}</Badge>
              </div>
              <p className="job-message">{job.message}</p>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.min(100, Math.round((job.samples_captured / Math.max(1, job.required_samples)) * 100))}%` }}
                />
              </div>
              <div className="job-foot">
                <span>{job.samples_captured} of {job.required_samples} samples captured</span>
                {jobActive && (
                  <button type="button" className="btn btn-danger btn-sm" onClick={cancelJob} disabled={cancelling || job.status === 'cancelling'}>
                    {cancelling || job.status === 'cancelling' ? 'Cancelling...' : 'Cancel capture'}
                  </button>
                )}
              </div>
            </div>
          )}
        </Card>

      </div>

      <Card title="Registration status" padded={false}>
        {students.length === 0 ? (
          <EmptyState icon="face" title="No students to show" message="Add students first." />
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>USN</th>
                  <th>Face template</th>
                  <th>Samples</th>
                  <th>Last updated</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((student) => (
                  <tr key={student.student_id}>
                    <td data-label="Student" className="cell-main">{student.name}</td>
                    <td data-label="USN">{student.usn}</td>
                    <td data-label="Face template">
                      {student.face_registered && student.consent_given && <Badge tone="good">Registered</Badge>}
                      {student.face_registered && !student.consent_given && <Badge tone="warn">Consent pending</Badge>}
                      {!student.face_registered && <Badge tone="neutral">Not registered</Badge>}
                    </td>
                    <td data-label="Samples">{student.face_registered ? student.sample_count : '—'}</td>
                    <td data-label="Last updated">{student.face_updated_at ? new Date(student.face_updated_at.replace(' ', 'T')).toLocaleString() : '—'}</td>
                    <td data-label="Actions">
                      <div className="row-actions">
                        {student.face_registered && !student.consent_given && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => confirmConsent(student)} disabled={consentBusyId === student.student_id}>
                            {consentBusyId === student.student_id ? 'Saving...' : 'Confirm consent'}
                          </button>
                        )}
                        {student.face_registered && (
                          <button type="button" className="btn btn-ghost-danger btn-sm" onClick={() => setDeleting(student)}>
                            <Icon name="trash" size={15} /> Delete
                          </button>
                        )}
                        <button type="button" className="btn btn-secondary btn-sm" disabled={starting || jobActive} onClick={() => { window.scrollTo(0, 0); setConsent(false); setJob(null); setStudentId(String(student.student_id)); setError(''); setMessage(''); }}>
                          {student.face_registered ? 'Select to update' : 'Select'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {deleting && (
        <ConfirmDialog
          title="Delete face encoding?"
          message={`${deleting.name} (${deleting.usn}) will no longer be recognized by the camera. Attendance history is not affected. You can register the face again later.`}
          confirmLabel="Delete encoding"
          busy={deleteBusy}
          onConfirm={deleteFace}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
